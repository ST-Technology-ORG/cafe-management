import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { AuthService } from '../src/modules/auth/auth.service';
import { resetPassword } from '../src/modules/auth/password-reset';
import { mailer } from '../src/utils/mailer';
import { PlatformAdmin } from '../src/modules/platform/platform.common';
import { disableTwoFactor, enableTwoFactor, inviteAdmin, listAdmins, removeAdmin, setAdminAccess, setupTwoFactor } from '../src/modules/platform/team';
import { codeAt, encryptSecret, makeChallenge, stepNow, TwoFactorNeeded, useCode } from '../src/utils/two-factor';
import { cleanUp, makeCafe, prisma } from './helpers';

const password = 'a-long-password';
let tenantId: string;
let boss: PlatformAdmin;
let helper: PlatformAdmin;
let email: string;
const add = async (name: string, platformRole: 'OWNER' | 'SUPPORT') => {
    const user = await prisma.user.create({ data: { tenantId, email: `${name}-${tenantId}@example.com`, name, role: 'SUPER_ADMIN', platformRole, password: await bcrypt.hash(password, 4) } });
    return { id: user.id, name, role: platformRole };
};
const challengeFor = (address: string) => AuthService.login(address, password).then(() => assert.fail('no code was asked for'), (error) => (assert.ok(error instanceof TwoFactorNeeded), error.challenge as string));

const mailWorks = mailer.isConfigured;
before(async () => {
    mailer.isConfigured = () => false;
    tenantId = (await makeCafe()).tenantId;
    await prisma.tenant.update({ where: { id: tenantId }, data: { isPlatform: true } });
    boss = await add('boss', 'OWNER');
    helper = await add('helper', 'SUPPORT');
    email = `boss-${tenantId}@example.com`;
});
after(async () => {
    mailer.isConfigured = mailWorks;
    await prisma.platformActivity.deleteMany({ where: { userId: { in: [boss.id, helper.id] } } });
    await cleanUp();
});

test('codes are the ones authenticator apps make', () => {
    // RFC 6238, appendix B, last six digits.
    const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
    assert.deepEqual([59, 1111111109, 20000000000].map((time) => codeAt(secret, stepNow(time * 1000))), ['287082', '081804', '353130']);
});

test('two-step sign-in: set up, sign in with a code once, or with a recovery code once', async () => {
    const before = await AuthService.login(email, password);
    await assert.rejects(setupTwoFactor(boss, 'wrong'), /password/);
    const { secret } = await setupTwoFactor(boss, password);
    assert.ok((await AuthService.login(email, password)).accessToken, 'nothing changes until it is confirmed');
    assert.ok(!(await prisma.user.findUniqueOrThrow({ where: { id: boss.id } })).twoFactorSecret!.includes(secret));
    await new Promise((resolve) => setTimeout(resolve, 1100));
    const now = stepNow();
    const { recoveryCodes, refreshToken } = await enableTwoFactor(boss, codeAt(secret, now));
    assert.equal(recoveryCodes.length, 10);
    await assert.rejects(AuthService.refreshToken(before.refreshToken), 'older sessions end');
    await AuthService.refreshToken(refreshToken);

    const challenge = await challengeFor(email);
    assert.throws(() => jwt.verify(challenge, process.env.JWT_SECRET!), 'a challenge is no sign-in token');
    await assert.rejects(AuthService.loginWithCode(challenge, codeAt(secret, now)), /already used/);
    await assert.rejects(AuthService.loginWithCode('made-up', codeAt(secret, now + 1)), /sign in again/);
    assert.equal((await AuthService.loginWithCode(challenge, codeAt(secret, now + 1))).user.platformRole, 'OWNER');
    const both = await Promise.allSettled([1, 2].map(() => AuthService.loginWithCode(challenge, recoveryCodes[0].toUpperCase())));
    assert.deepEqual(both.map((result) => result.status).sort(), ['fulfilled', 'rejected']);
    await disableTwoFactor(boss, password, recoveryCodes[1]);
    assert.ok((await AuthService.login(email, password)).accessToken);
});

test('guessing codes locks the account for a while', async () => {
    const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
    await prisma.user.update({ where: { id: helper.id }, data: { twoFactorSecret: encryptSecret(secret), twoFactorAt: new Date() } });
    const wrong = ['000000', '111111', '222222', '333333', '444444', '555555', '666666'].filter((code) => ![-1, 0, 1, 2].some((shift) => codeAt(secret, stepNow() + shift) === code)).slice(0, 5);
    for (const code of wrong) assert.equal(await useCode(helper.id, code), false);
    await assert.rejects(AuthService.loginWithCode(makeChallenge(helper.id), codeAt(secret, stepNow())), /Too many/);
});

test('a super admin adds people, who choose their own password', async () => {
    const address = `new-${tenantId}@example.com`;
    const input = { name: 'Nima', email: address.toUpperCase(), role: 'SUPPORT', permissions: ['billing', 'support'], password };
    await assert.rejects(inviteAdmin(boss, { ...input, password: 'wrong' }), /password is not right/);
    await assert.rejects(inviteAdmin(boss, { ...input, permissions: ['everything'] }), /what this person may do/);
    await assert.rejects(inviteAdmin(boss, { ...input, role: 'ADMIN' }), /super admin or staff/);
    await assert.rejects(inviteAdmin(boss, { ...input, email }), /already has an account/);
    const { setupLink, emailed } = await inviteAdmin(boss, input);
    assert.equal(emailed, false);
    const token = setupLink.split('#token=')[1];
    await assert.rejects(resetPassword(token, 'short'), /at least 10/);
    assert.ok(await resetPassword(token, 'long-enough-1'));
    const { user } = await AuthService.login(address, 'long-enough-1');
    assert.deepEqual([user.platformAdmin, user.platformRole, user.platformPermissions], [true, 'SUPPORT', ['support', 'billing']]);

    // Removed and added again: the same account, with the new access only and the old password gone.
    await removeAdmin(boss, user.id);
    await assert.rejects(AuthService.login(address, 'long-enough-1'), /Invalid/);
    await inviteAdmin(boss, { ...input, permissions: [] });
    assert.deepEqual((await listAdmins()).find((row) => row.email === address)?.permissions, []);
    await assert.rejects(AuthService.login(address, 'long-enough-1'), /Invalid/);
});

test('access can be changed and taken away, but never from yourself', async () => {
    const access = async () => (await listAdmins()).find((row) => row.id === helper.id);
    await assert.rejects(removeAdmin(boss, boss.id), /your own/);
    await assert.rejects(setAdminAccess(helper, boss.id, { role: 'SUPPORT', permissions: [] }), /no longer a super admin/);
    await assert.rejects(setAdminAccess(boss, helper.id, { role: 'KING' }), /super admin or staff/);
    await setAdminAccess(boss, helper.id, { role: 'SUPPORT', permissions: ['plans'] });
    assert.deepEqual((await access())?.permissions, ['plans']);
    await assert.rejects(setAdminAccess(boss, helper.id, { role: 'OWNER' }), /password is not right/);
    await setAdminAccess(boss, helper.id, { role: 'OWNER', password });
    assert.deepEqual([(await access())?.role, (await access())?.permissions], ['OWNER', []]);
    // Two super admins removing each other at once: one of them stays.
    const both = await Promise.allSettled([removeAdmin(boss, helper.id), removeAdmin(helper, boss.id)]);
    assert.deepEqual(both.map((result) => result.status).sort(), ['fulfilled', 'rejected']);
    assert.equal((await listAdmins()).filter((row) => [boss.id, helper.id].includes(row.id)).length, 1);
});
