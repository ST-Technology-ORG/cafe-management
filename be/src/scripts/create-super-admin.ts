import 'dotenv/config';
import { createInterface } from 'readline';
import { Writable } from 'stream';
import prisma from '../config/database';
import { createSuperAdmin, passwordProblem } from '../modules/platform/create-super-admin';

/**
 * Makes an account that can manage every cafe.
 *
 *   pnpm super-admin                            on your machine
 *   node dist/scripts/create-super-admin.js     inside the deployed container
 *
 * Add --support for someone who may look at cafes and help people sign in, but not change money or access.
 *
 * It asks for everything. Without a terminal, set SUPER_ADMIN_EMAIL, SUPER_ADMIN_NAME and SUPER_ADMIN_PASSWORD.
 */
const askAll = async () => {
    let muted = false;
    const output = new Writable({
        write(chunk, _encoding, done) {
            if (!muted) process.stdout.write(chunk);
            done();
        },
    });
    const lines = createInterface({ input: process.stdin, output, terminal: true });
    const ask = (question: string, hidden = false) =>
        new Promise<string>((resolve) => {
            muted = false;
            lines.question(question, (answer) => {
                if (hidden) process.stdout.write('\n');
                resolve(answer);
            });
            muted = hidden;
        });
    lines.on('SIGINT', () => process.exit(130));
    try {
        const email = await ask('Email: ');
        const name = await ask('Name: ');
        for (;;) {
            const password = await ask('Password (10 characters or more, not shown): ', true);
            const problem = passwordProblem(password) ?? ((await ask('Password again: ', true)) === password ? null : 'The two passwords are not the same');
            if (!problem) return { email, name, password };
            console.log(`${problem}. Try again.`);
        }
    } finally {
        lines.close();
    }
};

const fromEnvironment = () => {
    const { SUPER_ADMIN_EMAIL: email, SUPER_ADMIN_NAME: name, SUPER_ADMIN_PASSWORD: password } = process.env;
    if (!email || !name || !password) throw new Error('Set SUPER_ADMIN_EMAIL, SUPER_ADMIN_NAME and SUPER_ADMIN_PASSWORD, or run this in a terminal');
    return { email, name, password };
};

const main = async () => {
    const database = process.env.DATABASE_URL ? new URL(process.env.DATABASE_URL) : null;
    if (!database) throw new Error('DATABASE_URL is not set');
    console.log(`Making a super admin in ${database.pathname.slice(1)} on ${database.hostname}`);
    const user = await createSuperAdmin({ ...(process.stdin.isTTY ? await askAll() : fromEnvironment()), support: process.argv.includes('--support') });
    console.log(`Done. ${user.email} can now sign in on the normal page.`);
};

main()
    .catch((error) => {
        console.error(error instanceof Error ? error.message : error);
        process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
