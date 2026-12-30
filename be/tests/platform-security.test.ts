import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { AuthService } from '../src/modules/auth/auth.service';
import { PlatformAdmin } from '../src/modules/platform/platform.common';
import { disableTwoFactor, enableTwoFactor, listAdmins, removeAdmin, setAdminRole, setupTwoFactor } from '../src/modules/platform/team';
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

before(async () => {
    tenantId = (await makeCafe()).tenantId;
    await prisma.tenant.update({ where: { id: tenantId }, data: { isPlatform: true } });
    boss = await add('boss', 'OWNER');
    helper = await add('helper', 'SUPPORT');
    email = `boss-${tenantId}@example.com`;
});
after(async () => {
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

test('access can be changed and taken away, but never from yourself', async () => {
    await assert.rejects(removeAdmin(boss, boss.id), /your own/);
    await assert.rejects(setAdminRole(helper, boss.id, 'SUPPORT'), /no longer have full access/);
    await assert.rejects(setAdminRole(boss, helper.id, 'KING'), /Choose a role/);
    assert.equal((await setAdminRole(boss, helper.id, 'OWNER')).find((row) => row.id === helper.id)?.role, 'OWNER');
    await removeAdmin(boss, helper.id);
    assert.ok(!(await listAdmins()).some((row) => row.id === helper.id));
    await assert.rejects(AuthService.login(`helper-${tenantId}@example.com`, password), /Invalid/);
});
