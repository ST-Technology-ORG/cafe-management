import { randomBytes } from 'crypto';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { Prisma } from '@prisma/client';
import prisma from '../../config/database';
import { createResetLink, requestPasswordReset } from '../auth/password-reset';
import { composeMail, mailer } from '../../utils/mailer';
import { parseDay, parseText, today } from '../accounting/accounting.common';
import { CAFES, changeCafe, inTransaction, logPlatform, PlatformAdmin, PlatformError } from './platform.common';
import { provisionCafe } from './provision';

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const parseEmail = (raw: unknown) => {
    const email = parseText(raw, 'Email', { required: true, max: 200 }).toLowerCase();
    if (!EMAIL.test(email)) throw new PlatformError(400, 'That email is not valid');
    return email;
};
const emailTaken = async (error: unknown): Promise<never> => {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw new PlatformError(409, 'That email already has an account');
    throw error;
};
const personOf = async (tenantId: string, userId: string) => {
    const user = await prisma.user.findFirst({ where: { id: userId, tenantId, isActive: true, tenant: CAFES }, select: { id: true, name: true, email: true } });
    if (!user) throw new PlatformError(404, 'Person not found');
    return user;
};
/** Refresh tokens from before this moment are refused; an access token lasts at most 15 more minutes. */
const endSessions = () => ({ refreshToken: null, passwordChangedAt: new Date() });

// ---- Add a cafe ----
export const createCafe = async (admin: PlatformAdmin, body: Record<string, unknown>) => {
    const cafeName = parseText(body.cafeName, 'Cafe name', { required: true, max: 80 });
    const ownerName = parseText(body.ownerName, 'Owner name', { required: true, max: 80 });
    const email = parseEmail(body.email);
    const dueDay = body.dueDate ? parseDay(body.dueDate, 'First payment date') : null;
    if (dueDay && dueDay <= today()) throw new PlatformError(400, 'Choose a day after today');
    const plan = typeof body.planId === 'string' ? await prisma.plan.findFirst({ where: { id: body.planId, isActive: true }, select: { id: true, name: true } }) : null;
    if (!plan) throw new PlatformError(400, 'Choose a plan');
    // Nobody knows this password. The owner chooses their own with the link.
    const password = await bcrypt.hash(randomBytes(32).toString('base64url'), 10);
    const { tenant, user } = await inTransaction(async (tx) => {
        const made = await provisionCafe(tx, { cafeName, ownerName, email, password, planId: plan.id, dueDay });
        await logPlatform(tx, admin, 'cafe', `Added the cafe ${cafeName} for ${email} on ${plan.name}`, made.tenant);
        return made;
    }).catch(emailTaken);
    const setupLink = await createResetLink(user.id, 3 * 24 * 60);
    let emailed = false;
    if (mailer.isConfigured()) {
        emailed = await mailer
            .send({
                to: email,
                subject: `${cafeName} is ready`,
                ...composeMail([`Hello ${ownerName}, your cafe ${cafeName} is ready in Cafe Management.`, 'Choose your password with this link. It works once, for 3 days.'], { label: 'Choose a password', url: setupLink }),
            })
            .then(() => true)
            .catch((error) => (console.error('Could not send a welcome email', error), false));
    }
    return { id: tenant.id, setupLink, emailed };
};

// ---- Help someone get back in ----
export const sendReset = async (admin: PlatformAdmin, id: string, userId: string) => {
    const user = await personOf(id, userId);
    if (!mailer.isConfigured()) throw new PlatformError(503, 'Emails are not set up on the server (SMTP settings)');
    if (!(await requestPasswordReset(user.email))) throw new PlatformError(429, 'They were just sent a link. Wait a minute and try again.');
    await changeCafe(admin, id, 'support', async (_tx, cafe) => `Sent a password link to ${user.email} of ${cafe.name}`);
};

export const signOutEverywhere = async (admin: PlatformAdmin, id: string, userId: string) => {
    const user = await personOf(id, userId);
    await changeCafe(admin, id, 'support', async (tx, cafe) => {
        await tx.user.update({ where: { id: user.id }, data: endSessions() });
        return `Signed out every device of ${user.email} of ${cafe.name}`;
    });
};

/** Whoever has the new address can reset the password, so the old one is told, and both are logged. */
export const changeEmail = async (admin: PlatformAdmin, id: string, userId: string, raw: unknown) => {
    const email = parseEmail(raw);
    const user = await personOf(id, userId);
    if (email === user.email) throw new PlatformError(400, 'That is already their email');
    await changeCafe(admin, id, 'support', async (tx, cafe) => {
        await tx.user.update({ where: { id: user.id }, data: { email, ...endSessions() } });
        await tx.passwordReset.deleteMany({ where: { userId: user.id } });
        return `Changed the email of ${user.name} of ${cafe.name} from ${user.email} to ${email}`;
    }).catch(emailTaken);
    if (mailer.isConfigured()) {
        mailer
            .send({ to: user.email, subject: 'Your sign-in email was changed', ...composeMail([`Hello ${user.name}, our support changed the email you sign in with to ${email}, and signed out every device.`, 'If you did not ask for this, contact support right away.']) })
            .catch((error) => console.error('Could not send the email changed notice', error));
    }
};

// ---- See a cafe's screens ----
const VIEW_MINUTES = 30;
export const startView = async (admin: PlatformAdmin, id: string) => {
    const session = { id: '', expiresAt: new Date(Date.now() + VIEW_MINUTES * 60_000) };
    await changeCafe(admin, id, 'view', async (tx, cafe) => {
        session.id = (await tx.viewSession.create({ data: { userId: admin.id, tenantId: id, expiresAt: session.expiresAt } })).id;
        // The owner sees it in their own activity log too.
        await tx.activityLog.create({ data: { tenantId: id, userId: null, userName: `${admin.name} (support)`, area: 'signin', summary: 'Support opened your cafe to look at it. They could not change anything.' } });
        return `Opened ${cafe.name} to look at it`;
    });
    const token = jwt.sign({ id: admin.id, email: '', role: 'ADMIN', tenantId: id, branchIds: [], viewSession: session.id }, process.env.JWT_SECRET!, { expiresIn: VIEW_MINUTES * 60 });
    return { token, expiresAt: session.expiresAt, viewSession: session.id };
};
export const endView = async (admin: PlatformAdmin, viewSession: string) => {
    await prisma.viewSession.updateMany({ where: { id: viewSession, userId: admin.id, endedAt: null }, data: { endedAt: new Date() } });
};

// ---- Announcements ----
export const listAnnouncements = async () => {
    const rows = await prisma.announcement.findMany({ orderBy: { createdAt: 'desc' }, take: 100 });
    const names = new Map((await prisma.tenant.findMany({ where: { ...CAFES, id: { in: rows.flatMap((row) => row.tenantIds) } }, select: { id: true, name: true } })).map((cafe) => [cafe.id, cafe.name]));
    return rows.map(({ tenantIds, ...row }) => ({ ...row, everyone: tenantIds.length === 0, cafes: tenantIds.map((id) => names.get(id) ?? 'A deleted cafe') }));
};
const momentOf = (raw: unknown, label: string) => {
    if (raw === undefined || raw === null || raw === '') return null;
    const date = typeof raw === 'string' ? new Date(raw) : null;
    if (!date || Number.isNaN(date.getTime())) throw new PlatformError(400, `${label} is not a valid time`);
    return date;
};
export const createAnnouncement = async (admin: PlatformAdmin, body: Record<string, unknown>) => {
    const message = parseText(body.message, 'Message', { required: true, max: 300 });
    const tone = body.tone === 'WARNING' ? 'WARNING' : 'INFO';
    const startsAt = momentOf(body.startsAt, 'Start') ?? new Date();
    const endsAt = momentOf(body.endsAt, 'End');
    if (endsAt && (endsAt <= startsAt || endsAt <= new Date())) throw new PlatformError(400, 'The end must be later than the start and than now');
    if (body.tenantIds !== undefined && !Array.isArray(body.tenantIds)) throw new PlatformError(400, 'Choose the cafes');
    const tenantIds = [...new Set((body.tenantIds as unknown[] | undefined)?.map(String) ?? [])];
    // An empty list means every cafe, so that has to be said on purpose.
    if (!tenantIds.length && body.everyone !== true) throw new PlatformError(400, 'Choose at least one cafe, or all of them');
    if (tenantIds.length && (await prisma.tenant.count({ where: { ...CAFES, id: { in: tenantIds } } })) !== tenantIds.length) throw new PlatformError(400, 'One of the cafes was not found');
    await inTransaction(async (tx) => {
        await tx.announcement.create({ data: { message, tone, startsAt, endsAt, tenantIds, createdBy: admin.name } });
        await logPlatform(tx, admin, 'announcement', `Announced to ${tenantIds.length ? `${tenantIds.length} cafe${tenantIds.length > 1 ? 's' : ''}` : 'every cafe'}: ${message}`);
    });
    return listAnnouncements();
};
export const endAnnouncement = async (admin: PlatformAdmin, id: string) => {
    await inTransaction(async (tx) => {
        const now = new Date();
        const row = await tx.announcement.findUnique({ where: { id } });
        if (!row || (row.endsAt && row.endsAt <= now)) throw new PlatformError(409, 'This announcement is already over');
        await tx.announcement.update({ where: { id }, data: { endsAt: now } });
        await logPlatform(tx, admin, 'announcement', `Ended the announcement: ${row.message}`);
    });
    return listAnnouncements();
};
