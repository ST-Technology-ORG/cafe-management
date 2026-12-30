import { createHash, randomBytes } from 'crypto';
import bcrypt from 'bcryptjs';
import prisma from '../../config/database';
import { composeMail, mailer } from '../../utils/mailer';

const LINK_MINUTES = 30;
const MINUTE = 60_000;
const MAX_LINKS_PER_HOUR = 5;
export const PLATFORM_PASSWORD = 10;
export class WeakPassword extends Error {
    constructor() {
        super(`Your account can open every cafe, so the password needs at least ${PLATFORM_PASSWORD} characters`);
    }
}

const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

/** A one-time link to choose a password. Whoever has it can take the account, so it only goes to its owner or a platform admin. */
export const createResetLink = async (userId: string, minutes: number) => {
    const token = randomBytes(32).toString('base64url');
    await prisma.passwordReset.create({ data: { userId, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + minutes * MINUTE) } });
    // After the #, so the token never reaches a server log on the way to the page.
    return `${process.env.FRONTEND_URL || 'http://localhost:4000'}/reset-password#token=${token}`;
};

/** Emails a one-time link. Returns false, having done nothing, if there is no such active user or they just got one. */
export const requestPasswordReset = async (email: string): Promise<boolean> => {
    const user = await prisma.user.findUnique({
        where: { email: email.trim().toLowerCase() },
        select: { id: true, name: true, email: true, isActive: true },
    });
    if (!user?.isActive) return false;

    const now = Date.now();
    await prisma.passwordReset.deleteMany({ where: { userId: user.id, createdAt: { lt: new Date(now - 60 * MINUTE) } } });
    const recent = await prisma.passwordReset.findMany({ where: { userId: user.id }, select: { createdAt: true } });
    if (recent.length >= MAX_LINKS_PER_HOUR || recent.some(({ createdAt }) => now - createdAt.getTime() < MINUTE)) return false;

    const url = await createResetLink(user.id, LINK_MINUTES);
    try {
        await mailer.send({
            to: user.email,
            subject: 'Reset your password',
            ...composeMail(
                [
                    `Hello ${user.name}, someone asked to reset the password of your Cafe Management account.`,
                    `This link works once, for ${LINK_MINUTES} minutes.`,
                    'If this was not you, ignore this email. Your password stays the same.',
                ],
                { label: 'Choose a new password', url }
            ),
        });
    } catch (error) {
        // So that trying again is not held back by a link that never arrived.
        await prisma.passwordReset.deleteMany({ where: { tokenHash: hashToken(url.split('#token=')[1]) } });
        throw error;
    }
    return true;
};

/** Changes the password and ends every session. Returns null if the link is unknown, used or too old. */
export const resetPassword = async (token: string, password: string) => {
    const tokenHash = hashToken(token);
    const reset = await prisma.passwordReset.findUnique({
        where: { tokenHash },
        select: { expiresAt: true, user: { select: { id: true, tenantId: true, name: true, email: true, isActive: true, tenant: { select: { isPlatform: true } } } } },
    });
    if (!reset || reset.expiresAt <= new Date() || !reset.user.isActive) return null;
    const { user } = reset;
    // These accounts reach every cafe, so a short password is not enough. The link stays good for another try.
    if (user.tenant.isPlatform && password.length < PLATFORM_PASSWORD) throw new WeakPassword();
    const hashed = await bcrypt.hash(password, 10);

    const changed = await prisma.$transaction(async (tx) => {
        // Deleting is what claims the link, so two requests at once cannot both use it.
        const { count } = await tx.passwordReset.deleteMany({ where: { tokenHash, expiresAt: { gt: new Date() } } });
        if (!count) return false;
        await tx.user.update({ where: { id: user.id }, data: { password: hashed, refreshToken: null, passwordChangedAt: new Date() } });
        await tx.passwordReset.deleteMany({ where: { userId: user.id } });
        return true;
        // The usual 5 seconds is short for a database that is not on the same machine.
    }, { maxWait: 20_000, timeout: 20_000 });
    if (!changed) return null;

    mailer
        .send({
            to: user.email,
            subject: 'Your password was changed',
            ...composeMail([
                `Hello ${user.name}, the password of your Cafe Management account was just changed, and every device was signed out.`,
                'If this was not you, use "Forgot password?" on the sign-in page right away.',
            ]),
        })
        .catch((error) => console.error('Could not send the password changed email', error));
    return user;
};
