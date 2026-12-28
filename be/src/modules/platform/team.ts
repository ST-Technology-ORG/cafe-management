import bcrypt from 'bcryptjs';
import prisma from '../../config/database';
import { qrDataUrl } from '../../utils/nepal-qr';
import { encryptSecret, newRecoveryCodes, newSecret, useCode } from '../../utils/two-factor';
import { parseText } from '../accounting/accounting.common';
import { AuthService } from '../auth/auth.service';
import { getSettings, inTransaction, logPlatform, PlatformAdmin, PlatformError, PlatformRole } from './platform.common';

const ROLES: PlatformRole[] = ['OWNER', 'SUPPORT'];
const roleName = (role: PlatformRole) => (role === 'OWNER' ? 'full access' : 'support access');

// ---- Super admins. They are added only from the command line (scripts/create-super-admin). ----
export const listAdmins = async () => {
    const admins = await prisma.user.findMany({
        where: { role: 'SUPER_ADMIN', isActive: true, tenant: { isPlatform: true } },
        select: { id: true, name: true, email: true, platformRole: true, twoFactorAt: true, createdAt: true },
        orderBy: { createdAt: 'asc' },
    });
    const seen = await prisma.activityLog.groupBy({ by: ['userId'], where: { area: 'signin', userId: { in: admins.map((admin) => admin.id) } }, _max: { createdAt: true } });
    const lastBy = new Map(seen.map((row) => [row.userId, row._max.createdAt]));
    return admins.map(({ platformRole, twoFactorAt, ...admin }) => ({ ...admin, role: platformRole === 'OWNER' ? 'OWNER' : 'SUPPORT', twoFactor: Boolean(twoFactorAt), lastSignIn: lastBy.get(admin.id) ?? null }));
};

/** Locks the platform tenant, so two owners cannot remove each other at the same moment and leave none. */
const changeAdmin = async (admin: PlatformAdmin, id: string, data: object, describe: (name: string) => string, staysOwner = false) => {
    if (id === admin.id) throw new PlatformError(400, 'You cannot change your own access. Ask another admin.');
    await inTransaction(async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "Tenant" WHERE "isPlatform" ORDER BY "id" FOR NO KEY UPDATE`;
        const all = await tx.user.findMany({ where: { role: 'SUPER_ADMIN', isActive: true, tenant: { isPlatform: true } }, select: { id: true, name: true, email: true, platformRole: true } });
        const target = all.find((user) => user.id === id);
        if (!target) throw new PlatformError(404, 'Admin not found');
        const me = all.find((user) => user.id === admin.id);
        if (me?.platformRole !== 'OWNER') throw new PlatformError(403, 'You no longer have full access');
        if (!staysOwner && !all.some((user) => user.platformRole === 'OWNER' && user.id !== id)) throw new PlatformError(409, 'Someone must keep full access');
        await tx.user.update({ where: { id }, data });
        await logPlatform(tx, admin, 'admin', describe(`${target.name} (${target.email})`));
    });
    return listAdmins();
};
export const setAdminRole = async (admin: PlatformAdmin, id: string, role: unknown) => {
    if (!ROLES.includes(role as PlatformRole)) throw new PlatformError(400, 'Choose a role');
    return changeAdmin(admin, id, { platformRole: role }, (name) => `Gave ${name} ${roleName(role as PlatformRole)}`, role === 'OWNER');
};
export const removeAdmin = (admin: PlatformAdmin, id: string) =>
    changeAdmin(admin, id, { isActive: false, refreshToken: null, passwordChangedAt: new Date() }, (name) => `Removed the super admin ${name}`);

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
