import assert from 'node:assert/strict';
import { after, before, beforeEach, test } from 'node:test';
import bcrypt from 'bcryptjs';
import { AuthService } from '../src/modules/auth/auth.service';
import { requestPasswordReset, resetPassword } from '../src/modules/auth/password-reset';
import { mailer } from '../src/utils/mailer';
import { cleanUp, makeCafe, prisma } from './helpers';

type Cafe = Awaited<ReturnType<typeof makeCafe>>;
let cafe: Cafe;
let email: string;
let userId: string;
let sent: Parameters<typeof mailer.send>[0][] = [];
const realSend = mailer.send;

const tokenIn = (mail: { text: string }) => mail.text.match(/#token=([\w-]+)/)![1];
/** Pretends the links so far were asked for a while ago, so the next one is not held back. */
const later = () => prisma.passwordReset.updateMany({ where: { userId }, data: { createdAt: new Date(Date.now() - 5 * 60_000) } });

before(async () => {
    cafe = await makeCafe();
    email = `reset-${cafe.tenantId}@example.com`;
});
beforeEach(async () => {
    sent = [];
    mailer.send = async (mail) => void sent.push(mail);
    await prisma.user.deleteMany({ where: { tenantId: cafe.tenantId } });
    const user = await prisma.user.create({
        data: { tenantId: cafe.tenantId, email, name: '<b>Asha</b>', role: 'ADMIN', password: await bcrypt.hash('old-password', 4) },
    });
    userId = user.id;
});
after(async () => {
    mailer.send = realSend;
    await cleanUp();
});

test('a link changes the password once, and ends the sessions from before', async () => {
    const old = await AuthService.login(email, 'old-password');
    await new Promise((resolve) => setTimeout(resolve, 1100));
    await requestPasswordReset(` ${email.toUpperCase()} `);
    assert.equal(sent.length, 1);
    assert.equal(sent[0].to, email);
    assert.ok(!sent[0].html.includes('<b>Asha'));
    const token = tokenIn(sent[0]);
    assert.equal(await prisma.passwordReset.count({ where: { tokenHash: token } }), 0);

    assert.equal((await resetPassword(token, 'new-password'))?.id, userId);
    assert.equal(await resetPassword(token, 'other-password'), null);
    assert.equal(sent[1].subject, 'Your password was changed');
    await assert.rejects(AuthService.login(email, 'old-password'), /Invalid credentials/);
    const fresh = await AuthService.login(email, 'new-password');
    await assert.rejects(AuthService.refreshToken(old.refreshToken), /Invalid or expired/);
    assert.ok((await AuthService.refreshToken(fresh.refreshToken)).accessToken);
});

test('two requests at once cannot both use a link', async () => {
    await requestPasswordReset(email);
    const results = await Promise.all(['first-password', 'second-password'].map((password) => resetPassword(tokenIn(sent[0]), password)));
    assert.equal(results.filter(Boolean).length, 1);
});

test('expired and made-up links are refused, and using one link cancels the others', async () => {
    await requestPasswordReset(email);
    await later();
    await requestPasswordReset(email);
    const [first, second] = sent.map(tokenIn);
    await prisma.passwordReset.updateMany({ where: { userId }, data: { expiresAt: new Date(Date.now() - 1000) } });
    assert.equal(await resetPassword(first, 'new-password'), null);
    assert.equal(await resetPassword('made-up', 'new-password'), null);
    await prisma.passwordReset.updateMany({ where: { userId }, data: { expiresAt: new Date(Date.now() + 60_000) } });
    assert.ok(await resetPassword(second, 'new-password'));
    assert.equal(await resetPassword(first, 'other-password'), null);
});

test('unknown and removed people get no email, and nobody can be flooded', async () => {
    await requestPasswordReset(`nobody-${email}`);
    await prisma.user.update({ where: { id: userId }, data: { isActive: false } });
    await requestPasswordReset(email);
    assert.equal(sent.length, 0);
    await prisma.user.update({ where: { id: userId }, data: { isActive: true } });
    await requestPasswordReset(email);
    await requestPasswordReset(email);
    assert.equal(sent.length, 1);
    for (let i = 0; i < 6; i++) {
        await later();
        await requestPasswordReset(email);
    }
    assert.equal(sent.length, 5);
});

test('a link that could not be sent does not hold back the next try', async () => {
    mailer.send = async () => {
        throw new Error('mail server down');
    };
    await assert.rejects(requestPasswordReset(email), /mail server down/);
    mailer.send = async (mail) => void sent.push(mail);
    await requestPasswordReset(email);
    assert.equal(sent.length, 1);
});
