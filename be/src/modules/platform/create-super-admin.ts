import bcrypt from 'bcryptjs';
import prisma from '../../config/database';
import { PLATFORM_PASSWORD } from '../auth/password-reset';
import { inTransaction } from './platform.common';

const PLATFORM_SLUG = 'platform-admins';

/** What is wrong with a password, or null. bcrypt only reads the first 72 bytes. */
export const passwordProblem = (password: string) =>
    password.length < PLATFORM_PASSWORD || Buffer.byteLength(password) > 72 ? `The password must be ${PLATFORM_PASSWORD} to 72 characters` : null;

/** For the command-line script, which makes the first super admin. Later ones are invited by a super admin (team.ts). */
export const createSuperAdmin = async (input: { email: string; name: string; password: string; support?: boolean }) => {
    const email = input.email.trim().toLowerCase();
    const name = input.name.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('That email is not valid');
    if (!name) throw new Error('A name is required');
    const problem = passwordProblem(input.password);
    if (problem) throw new Error(problem);
    if (await prisma.user.findUnique({ where: { email }, select: { id: true } })) {
        throw new Error('That email already has an account. Use another email for the super admin.');
    }

    const platformRole = input.support ? 'SUPPORT' : 'OWNER';
    const password = await bcrypt.hash(input.password, 12);
    return inTransaction(async (tx) => {
        const tenant = await tx.tenant.upsert({
            where: { slug: PLATFORM_SLUG },
            update: {},
            create: { slug: PLATFORM_SLUG, name: 'Platform admins', isPlatform: true },
        });
        if (!tenant.isPlatform) throw new Error(`A cafe already uses the slug "${PLATFORM_SLUG}"`);
        const user = await tx.user.create({
            data: { email, name, password, role: 'SUPER_ADMIN', platformRole, platformPermissions: input.support ? ['support'] : [], tenantId: tenant.id },
            select: { id: true, email: true, name: true },
        });
        await tx.platformActivity.create({
            data: { userId: user.id, userName: user.name, action: 'admin', summary: `${user.name} was made a super admin with ${input.support ? 'support' : 'full'} access from the command line` },
        });
        return user;
    });
};
