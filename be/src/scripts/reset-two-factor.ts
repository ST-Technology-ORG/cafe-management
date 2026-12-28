import 'dotenv/config';
import prisma from '../config/database';

/**
 * For a super admin who lost both the phone and the recovery codes.
 *
 *   pnpm super-admin:reset-2fa name@example.com
 *   node dist/scripts/reset-two-factor.js name@example.com     inside the deployed container
 */
const main = async () => {
    const email = process.argv[2]?.trim().toLowerCase();
    if (!email) throw new Error('Give the email of the super admin');
    const user = await prisma.user.findFirst({ where: { email, role: 'SUPER_ADMIN', tenant: { isPlatform: true } }, select: { id: true, name: true } });
    if (!user) throw new Error('No super admin has that email');
    await prisma.$transaction([
        prisma.user.update({ where: { id: user.id }, data: { twoFactorAt: null, twoFactorSecret: null, twoFactorStep: null, recoveryCodes: [], refreshToken: null, passwordChangedAt: new Date() } }),
        prisma.platformActivity.create({ data: { userId: user.id, userName: user.name, action: 'admin', summary: `Two-step sign-in of ${user.name} was turned off from the command line` } }),
    ]);
    console.log(`Done. ${email} can sign in with only the password, and was signed out everywhere.`);
};

main()
    .catch((error) => {
        console.error(error instanceof Error ? error.message : error);
        process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
