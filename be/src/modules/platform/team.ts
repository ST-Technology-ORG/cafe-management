import { randomBytes } from 'crypto';
import bcrypt from 'bcryptjs';
import { Prisma } from '@prisma/client';
import prisma from '../../config/database';
import { composeMail, mailer } from '../../utils/mailer';
import { qrDataUrl } from '../../utils/nepal-qr';
import { encryptSecret, newRecoveryCodes, newSecret, useCode } from '../../utils/two-factor';
import { parseText } from '../accounting/accounting.common';
import { AuthService } from '../auth/auth.service';
import { createResetLink } from '../auth/password-reset';
import { getSettings, inTransaction, logPlatform, PLATFORM_PERMISSIONS, PlatformAdmin, PlatformError, PlatformPermission, PlatformRole, readPermissions } from './platform.common';
import { parseEmail } from './support';

// ---- The team: super admins and staff. The first one comes from the command line (scripts/create-super-admin). ----
const TEAM = { role: 'SUPER_ADMIN', tenant: { isPlatform: true } } satisfies Prisma.UserWhereInput;
const PERMISSION_NAMES: Record<PlatformPermission, string> = {
    support: 'help people sign in and view cafes',
    billing: 'see income and record payments',
    plans: 'change plans and prices',
    cafes: 'add and suspend cafes',
    announcements: 'post announcements',
};
const accessText = ({ platformRole, platformPermissions }: Access) =>
    platformRole === 'OWNER' ? 'as super admin' : `as staff (${readPermissions(platformPermissions).map((key) => PERMISSION_NAMES[key]).join(', ') || 'can only look'})`;

interface Access {
    platformRole: PlatformRole;
    platformPermissions: PlatformPermission[];
}
const parseAccess = (body: Record<string, unknown>): Access => {
    if (body.role === 'OWNER') return { platformRole: 'OWNER', platformPermissions: [] };
    if (body.role !== 'SUPPORT') throw new PlatformError(400, 'Choose super admin or staff');
    const given = body.permissions;
    if (!Array.isArray(given) || given.some((key) => !PLATFORM_PERMISSIONS.includes(key))) throw new PlatformError(400, 'Choose what this person may do');
    return { platformRole: 'SUPPORT', platformPermissions: readPermissions(given) };
};

export const listAdmins = async () => {
    const admins = await prisma.user.findMany({
        where: { ...TEAM, isActive: true },
        select: { id: true, name: true, email: true, platformRole: true, platformPermissions: true, twoFactorAt: true, createdAt: true },
        orderBy: { createdAt: 'asc' },
    });
    const seen = await prisma.activityLog.groupBy({ by: ['userId'], where: { area: 'signin', userId: { in: admins.map((admin) => admin.id) } }, _max: { createdAt: true } });
    const lastBy = new Map(seen.map((row) => [row.userId, row._max.createdAt]));
    return admins.map(({ platformRole, platformPermissions, twoFactorAt, ...admin }) => ({
        ...admin,
        role: platformRole === 'OWNER' ? ('OWNER' as const) : ('SUPPORT' as const),
        permissions: readPermissions(platformPermissions),
        twoFactor: Boolean(twoFactorAt),
        lastSignIn: lastBy.get(admin.id) ?? null,
    }));
};

/** Locks the platform, and checks again that this person is still a super admin, so two cannot remove each other at once. */
const lockTeam = async (tx: Prisma.TransactionClient, admin: PlatformAdmin) => {
    await tx.$queryRaw`SELECT "id" FROM "Tenant" WHERE "isPlatform" ORDER BY "id" FOR NO KEY UPDATE`;
    const me = await tx.user.findFirst({ where: { ...TEAM, id: admin.id, isActive: true, platformRole: 'OWNER' }, select: { tenantId: true } });
    if (!me) throw new PlatformError(403, 'You are no longer a super admin');
    return me.tenantId;
};
/** Giving someone access to every cafe needs more than a computer that was left signed in. */
const confirmItIsYou = async (admin: PlatformAdmin, body: Record<string, unknown>) => {
    await checkPassword(admin.id, body.password);
    if ((await twoFactorStatus(admin.id)).enabled) await requireCode(admin.id, body.code);
};

/** Makes the account with a password nobody knows, and returns a link to choose one. Someone removed earlier gets the same account back. */
export const inviteAdmin = async (admin: PlatformAdmin, body: Record<string, unknown>) => {
    const name = parseText(body.name, 'Name', { required: true, max: 80 });
    const email = parseEmail(body.email);
    const access = parseAccess(body);
    await confirmItIsYou(admin, body);
    const password = await bcrypt.hash(randomBytes(32).toString('base64url'), 10);
    const userId = await inTransaction(async (tx) => {
        const tenantId = await lockTeam(tx, admin);
        const known = await tx.user.findUnique({ where: { email }, select: { id: true, isActive: true, role: true, tenant: { select: { isPlatform: true } } } });
        const former = known && !known.isActive && known.role === 'SUPER_ADMIN' && known.tenant.isPlatform;
        if (known && !former) throw new PlatformError(409, 'That email already has an account. Use another email.');
        const fresh = { name, password, ...access, isActive: true };
        const { id } = former
            ? await tx.user.update({ where: { id: known.id }, data: { ...fresh, twoFactorAt: null, twoFactorSecret: null, twoFactorStep: null, recoveryCodes: [], refreshToken: null, passwordChangedAt: new Date() } })
            : await tx.user.create({ data: { ...fresh, email, role: 'SUPER_ADMIN', tenantId } });
        await logPlatform(tx, admin, 'admin', `Added ${name} (${email}) ${accessText(access)}`);
        return id;
    });
    const setupLink = await createResetLink(userId, 3 * 24 * 60);
    let emailed = false;
    if (mailer.isConfigured()) {
        emailed = await mailer
            .send({
                to: email,
                subject: 'You were added to the Cafe Management team',
                ...composeMail([`Hello ${name}, ${admin.name} added you to the platform team of Cafe Management.`, 'Choose your password with this link. It works once, for 3 days.'], { label: 'Choose a password', url: setupLink }),
            })
            .then(() => true)
            .catch((error) => (console.error('Could not send a team invitation', error), false));
    }
    return { setupLink, emailed };
};

const changeAdmin = async (admin: PlatformAdmin, id: string, data: Prisma.UserUpdateInput, describe: (name: string) => string) => {
    if (id === admin.id) throw new PlatformError(400, 'You cannot change your own access. Ask another super admin.');
    await inTransaction(async (tx) => {
        // The one doing this stays a super admin, so there is always at least one.
        await lockTeam(tx, admin);
        const target = await tx.user.findFirst({ where: { ...TEAM, id, isActive: true }, select: { name: true, email: true } });
        if (!target) throw new PlatformError(404, 'Person not found');
        await tx.user.update({ where: { id }, data });
        await logPlatform(tx, admin, 'admin', describe(`${target.name} (${target.email})`));
    });
    return listAdmins();
};
export const setAdminAccess = async (admin: PlatformAdmin, id: string, body: Record<string, unknown>) => {
    const access = parseAccess(body);
    if (access.platformRole === 'OWNER') await confirmItIsYou(admin, body);
    return changeAdmin(admin, id, access, (name) => `Changed the access of ${name}: now ${accessText(access)}`);
};
export const removeAdmin = (admin: PlatformAdmin, id: string) =>
    changeAdmin(admin, id, { isActive: false, refreshToken: null, passwordChangedAt: new Date(), passwordResets: { deleteMany: {} } }, (name) => `Removed ${name} from the team`);

// ---- Settings ----
const NUMBERS = { trialDays: ['Trial days', 365], graceDays: ['Grace days', 90], reminderDays: ['Reminder days', 60] } as const;
const SWITCHES = ['autoSuspend', 'requireTwoFactor'] as const;
const LABELS = { trialDays: 'trial days', graceDays: 'grace days', reminderDays: 'reminder days', autoSuspend: 'automatic suspension', requireTwoFactor: 'two-step sign-in for everyone', supportContact: 'support contact' };
const said = (value: unknown) => (value === true ? 'on' : value === false ? 'off' : (value ?? 'none'));

export const saveSettings = async (admin: PlatformAdmin, body: Record<string, unknown>) => {
    const before = await getSettings();
    const after = { ...before };
    for (const key of Object.keys(NUMBERS) as (keyof typeof NUMBERS)[]) {
        const [label, max] = NUMBERS[key];
        const value = body[key] === '' || body[key] === null ? NaN : Number(body[key]);
        if (!Number.isInteger(value) || value < 0 || value > max) throw new PlatformError(400, `${label} must be a whole number from 0 to ${max}`);
        after[key] = value;
    }
    for (const key of SWITCHES) {
        if (typeof body[key] !== 'boolean') throw new PlatformError(400, 'Choose on or off');
        after[key] = body[key];
    }
    after.supportContact = parseText(body.supportContact, 'Support contact', { max: 120 }) || null;
    if (after.requireTwoFactor && !before.requireTwoFactor && !(await twoFactorStatus(admin.id)).enabled) throw new PlatformError(409, 'Turn on two-step sign-in for yourself first');
    const changes = (Object.keys(LABELS) as (keyof typeof LABELS)[]).filter((key) => before[key] !== after[key]).map((key) => `${LABELS[key]} ${said(before[key])} to ${said(after[key])}`);
    if (changes.length) {
        await inTransaction(async (tx) => {
            await tx.platformSettings.upsert({ where: { id: 1 }, create: { id: 1, ...after }, update: after });
            await logPlatform(tx, admin, 'settings', `Changed the settings: ${changes.join(', ')}`);
        });
    }
    return after;
};

// ---- Two-step sign-in ----
export const twoFactorStatus = async (userId: string) => {
    const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { twoFactorAt: true, recoveryCodes: true } });
    return { enabled: Boolean(user.twoFactorAt), since: user.twoFactorAt, recoveryCodesLeft: user.recoveryCodes.length };
};
const checkPassword = async (userId: string, password: unknown) => {
    const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { password: true, email: true } });
    if (typeof password !== 'string' || !(await bcrypt.compare(password, user.password))) throw new PlatformError(400, 'That password is not right');
    return user.email;
};
export const requireCode = async (userId: string, code: unknown, options?: Parameters<typeof useCode>[2]) => {
    if (!(await useCode(userId, code, options))) throw new PlatformError(400, 'That code is not right, or was already used');
};

/** Nothing changes for signing in until `enableTwoFactor` has seen a code made with this secret. */
export const setupTwoFactor = async (admin: PlatformAdmin, password: unknown) => {
    const email = await checkPassword(admin.id, password);
    const secret = newSecret();
    const { count } = await prisma.user.updateMany({ where: { id: admin.id, twoFactorAt: null }, data: { twoFactorSecret: encryptSecret(secret), twoFactorStep: null } });
    if (!count) throw new PlatformError(409, 'Two-step sign-in is already on');
    const label = encodeURIComponent(`Cafe Management:${email}`);
    return { secret, qr: await qrDataUrl(`otpauth://totp/${label}?secret=${secret}&issuer=${encodeURIComponent('Cafe Management')}`) };
};
/** Ends every other session, since those were started with only a password, and gives this one new tokens. */
export const enableTwoFactor = async (admin: PlatformAdmin, code: unknown) => {
    if ((await twoFactorStatus(admin.id)).enabled) throw new PlatformError(409, 'Two-step sign-in is already on');
    await requireCode(admin.id, code, { recovery: false, pending: true });
    const { codes, hashes } = newRecoveryCodes();
    await inTransaction(async (tx) => {
        await tx.user.update({ where: { id: admin.id }, data: { twoFactorAt: new Date(), recoveryCodes: hashes, refreshToken: null, passwordChangedAt: new Date() } });
        await logPlatform(tx, admin, 'admin', `${admin.name} turned on two-step sign-in`);
    });
    return { recoveryCodes: codes, ...(await AuthService.startSession(admin.id)) };
};
export const disableTwoFactor = async (admin: PlatformAdmin, password: unknown, code: unknown) => {
    if ((await getSettings()).requireTwoFactor) throw new PlatformError(409, 'Two-step sign-in is required for every admin');
    await checkPassword(admin.id, password);
    await requireCode(admin.id, code);
    await inTransaction(async (tx) => {
        await tx.user.update({ where: { id: admin.id }, data: { twoFactorAt: null, twoFactorSecret: null, twoFactorStep: null, recoveryCodes: [] } });
        await logPlatform(tx, admin, 'admin', `${admin.name} turned off two-step sign-in`);
    });
};
export const renewRecoveryCodes = async (admin: PlatformAdmin, code: unknown) => {
    await requireCode(admin.id, code, { recovery: false });
    const { codes, hashes } = newRecoveryCodes();
    await prisma.user.update({ where: { id: admin.id }, data: { recoveryCodes: hashes } });
    return { recoveryCodes: codes };
};
