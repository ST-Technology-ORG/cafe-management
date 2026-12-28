import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import bcrypt from 'bcryptjs';
import express from 'express';
import jwt from 'jsonwebtoken';
import { AuthService } from '../src/modules/auth/auth.service';
import { createSuperAdmin } from '../src/modules/platform/create-super-admin';
import platformRoutes from '../src/modules/platform/platform.routes';
import { changePlan } from '../src/modules/platform/billing';
import { PlatformAdmin } from '../src/modules/platform/platform.common';
import { getCafe, listCafes, listPlatformActivity, reactivateCafe, suspendCafe } from '../src/modules/platform/platform.service';
import menuRoutes from '../src/modules/menu/menu.routes';
import { cleanUp, makeCafe, prisma } from './helpers';

type Cafe = Awaited<ReturnType<typeof makeCafe>>;
const password = 'owner-password';
const admin: PlatformAdmin = { id: `test-${randomUUID()}`, name: 'Tester', role: 'OWNER' };
const plans: string[] = [];
let cafe: Cafe;
let platform: Cafe;
let ownerEmail: string;
let users: Record<'platform' | 'cafeSuper' | 'owner', string>;
let base: string;
const app = express().use(express.json()).use('/platform', platformRoutes).use('/menu', menuRoutes);
let server: ReturnType<typeof app.listen>;

const token = (userId: string, tenantId: string, role: string) => jwt.sign({ id: userId, email: 'x', role, tenantId }, process.env.JWT_SECRET!, { expiresIn: '5m' });
const get = (path: string, auth?: string) => fetch(base + path, { headers: auth ? { authorization: `Bearer ${auth}` } : {} });

before(async () => {
    [cafe, platform] = await Promise.all([makeCafe(), makeCafe()]);
    await prisma.tenant.update({ where: { id: platform.tenantId }, data: { isPlatform: true } });
    ownerEmail = `owner-${cafe.tenantId}@example.com`;
    const hashed = await bcrypt.hash(password, 4);
    const make = async (tenantId: string, email: string, role: 'ADMIN' | 'SUPER_ADMIN') =>
        (await prisma.user.create({ data: { tenantId, email, role, name: 'Asha', password: hashed } })).id;
    users = {
        platform: await make(platform.tenantId, `platform-${platform.tenantId}@example.com`, 'SUPER_ADMIN'),
        cafeSuper: await make(cafe.tenantId, `super-${cafe.tenantId}@example.com`, 'SUPER_ADMIN'),
        owner: await make(cafe.tenantId, ownerEmail, 'ADMIN'),
    };
    server = app.listen(0);
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
    server?.close();
    await prisma.platformActivity.deleteMany({ where: { userId: admin.id } });
    await prisma.subscription.deleteMany({ where: { planId: { in: plans } } });
    await prisma.plan.deleteMany({ where: { id: { in: plans } } });
    await cleanUp();
});

test('only a super admin of the platform gets in, whatever the token says', async () => {
    assert.equal((await get('/platform/cafes')).status, 401);
    assert.equal((await get('/platform/cafes', token(users.owner, cafe.tenantId, 'SUPER_ADMIN'))).status, 403);
    assert.equal((await get('/platform/cafes', token(users.cafeSuper, cafe.tenantId, 'SUPER_ADMIN'))).status, 403);
    assert.equal((await get('/platform/cafes', token(users.platform, platform.tenantId, 'SUPER_ADMIN'))).status, 200);
    assert.equal((await AuthService.getMe(users.platform)).platformAdmin, true);
    assert.equal((await AuthService.getMe(users.cafeSuper)).platformAdmin, false);
});

test('the list finds a cafe by its owner, and never shows the platform itself', async () => {
    const { rows } = await listCafes({ search: ownerEmail.toUpperCase() });
    assert.deepEqual(rows.map((row) => [row.id, row.owner?.email, row.usage.seats]), [[cafe.tenantId, ownerEmail, 1]]);
    assert.equal((await listCafes({ search: platform.tenantId })).rows.length, 0);
    await assert.rejects(getCafe(platform.tenantId), /not found/);
    await assert.rejects(suspendCafe(admin, platform.tenantId, 'should not work'), /not found/);
});

test('sales count what was paid, without cancelled orders', async () => {
    await cafe.order({ paidAt: new Date() });
    await cafe.order({ paidAt: new Date(), status: 'CANCELLED' });
    await cafe.order();
    const found = await getCafe(cafe.tenantId);
    assert.deepEqual([found.recentSales, found.recentOrders], [113, 1]);
});

test('suspending stops staff and customers at once, and reactivating lets them back', async () => {
    const owner = token(users.owner, cafe.tenantId, 'ADMIN');
    const { refreshToken } = await AuthService.login(ownerEmail, password);
    assert.equal((await get('/menu/items', owner)).status, 200);
    assert.equal((await get(`/menu/${cafe.branchId}`)).status, 200);

    await assert.rejects(suspendCafe(admin, cafe.tenantId, ' '), /reason/);
    await suspendCafe(admin, cafe.tenantId, 'Not paid');
    assert.ok((await getCafe(cafe.tenantId)).suspendedAt);
    await assert.rejects(suspendCafe(admin, cafe.tenantId, 'Again'), /already/);
    assert.equal((await get('/menu/items', owner)).status, 403);
    assert.equal((await get(`/menu/${cafe.branchId}`)).status, 403);
    await assert.rejects(AuthService.login(ownerEmail, password), /suspended/);
    await assert.rejects(AuthService.login(ownerEmail, 'wrong'), /Invalid credentials/);
    await assert.rejects(AuthService.refreshToken(refreshToken));

    await reactivateCafe(admin, cafe.tenantId);
    assert.equal((await getCafe(cafe.tenantId)).suspendedAt, null);
    assert.equal((await get('/menu/items', owner)).status, 200);
    await AuthService.login(ownerEmail, password);
});

test('a plan change leaves one active subscription, and is logged', async () => {
    const [small, big] = await Promise.all(['Small', 'Big'].map((name) => prisma.plan.create({ data: { name, slug: `test-${randomUUID()}`, branchesLimit: 1 } })));
    plans.push(small.id, big.id);
    await changePlan(admin, cafe.tenantId, small.id);
    await changePlan(admin, cafe.tenantId, big.id);
    const after = await getCafe(cafe.tenantId);
    assert.equal(after.plan?.id, big.id);
    assert.deepEqual(after.subscriptions.map((row) => row.status), ['ACTIVE', 'CANCELLED']);
    await assert.rejects(changePlan(admin, cafe.tenantId, big.id), /already on Big/);
    await assert.rejects(changePlan(admin, cafe.tenantId, 'nope'), /Choose a plan/);
    const { rows } = await listPlatformActivity({ cafeId: cafe.tenantId });
    assert.deepEqual(rows.map((row) => row.action), ['plan', 'plan', 'reactivate', 'suspend']);
    assert.match(rows[0].summary, /from Small to Big/);
});

test('the script refuses a weak password and an email that is taken', async () => {
    await assert.rejects(createSuperAdmin({ email: 'new@example.com', name: 'New', password: 'short' }), /10 to 72/);
    await assert.rejects(createSuperAdmin({ email: ownerEmail, name: 'New', password: 'a-long-password' }), /already has an account/);
});
