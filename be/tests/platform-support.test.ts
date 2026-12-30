import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import bcrypt from 'bcryptjs';
import express from 'express';
import jwt from 'jsonwebtoken';
import authRoutes from '../src/modules/auth/auth.routes';
import { AuthService } from '../src/modules/auth/auth.service';
import { resetPassword } from '../src/modules/auth/password-reset';
import menuRoutes from '../src/modules/menu/menu.routes';
import { noticesFor } from '../src/modules/platform/cafe.routes';
import { getSettings, PlatformAdmin } from '../src/modules/platform/platform.common';
import platformRoutes from '../src/modules/platform/platform.routes';
import { getCafe, suspendCafe } from '../src/modules/platform/platform.service';
import { deleteCafe, exportedModels } from '../src/modules/platform/removal';
import { changeEmail, createAnnouncement, createCafe, endAnnouncement, endView, signOutEverywhere, startView } from '../src/modules/platform/support';
import { mailer } from '../src/utils/mailer';
import { cleanUp, makeCafe, prisma, syncBooks } from './helpers';

type Cafe = Awaited<ReturnType<typeof makeCafe>>;
let admin: PlatformAdmin;
let platform: Cafe;
let cafe: Cafe;
let other: Cafe;
let base: string;
const made: string[] = [];
const real = { ...mailer };
const app = express().use(express.json()).use('/platform', platformRoutes).use('/menu', menuRoutes).use('/auth', authRoutes);
let server: ReturnType<typeof app.listen>;
const call = (path: string, token: string, method = 'GET', body?: object) =>
    fetch(base + path, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
const signIn = (id: string, tenantId: string) => jwt.sign({ id, email: 'x', role: 'SUPER_ADMIN', tenantId }, process.env.JWT_SECRET!, { expiresIn: '5m' });

before(async () => {
    mailer.isConfigured = () => false;
    [platform, cafe, other] = await Promise.all([makeCafe(), makeCafe(), makeCafe()]);
    await prisma.tenant.update({ where: { id: platform.tenantId }, data: { isPlatform: true } });
    const user = await prisma.user.create({ data: { tenantId: platform.tenantId, email: `p-${platform.tenantId}@example.com`, name: 'Helper', role: 'SUPER_ADMIN', platformRole: 'OWNER', password: 'x' } });
    admin = { id: user.id, name: user.name, role: 'OWNER' };
    server = app.listen(0);
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
    Object.assign(mailer, real);
    server?.close();
    await prisma.announcement.deleteMany({ where: { createdBy: admin.name, tenantIds: { has: cafe.tenantId } } });
    await prisma.viewSession.deleteMany({ where: { userId: admin.id } });
    await prisma.platformActivity.deleteMany({ where: { userId: admin.id } });
    await prisma.tenant.deleteMany({ where: { id: { in: made } } });
    await cleanUp();
});

test('a new cafe gets a plan, a due date and an owner who chooses the password', async () => {
    const plan = await prisma.plan.findUniqueOrThrow({ where: { slug: 'starter' } });
    const email = `new-${randomUUID()}@example.com`;
    const input = { cafeName: 'Himal Cafe', ownerName: 'Asha', email: email.toUpperCase(), planId: plan.id };
    const { id, setupLink, emailed } = await createCafe(admin, input);
    made.push(id);
    assert.equal(emailed, false);
    const saved = await getCafe(id);
    assert.deepEqual([saved.owner?.email, saved.plan?.id, saved.billing.state], [email, plan.id, 'FREE']);
    await resetPassword(setupLink.split('#token=')[1], 'my-password');
    assert.equal((await AuthService.login(email, 'my-password')).user.tenantId, id);
    await assert.rejects(createCafe(admin, input), /already has an account/);
    await assert.rejects(createCafe(admin, { ...input, email: 'x' }), /not valid/);
});

test('a cafe that signs up by itself starts on the usual trial', async () => {
    const { user } = await AuthService.register({ email: `self-${randomUUID()}@example.com`, password: 'password', name: 'Asha', cafeName: 'Self Cafe' });
    made.push(user.tenantId);
    const [{ billing, plan }, { trialDays }] = await Promise.all([getCafe(user.tenantId), getSettings()]);
    assert.deepEqual([user.role, user.cafeName, plan?.slug, billing.days], ['ADMIN', 'Self Cafe', 'starter', trialDays || null]);
});

test('correcting an email signs out the old sessions, and stays inside the cafe', async () => {
    const old = `old-${randomUUID()}@example.com`;
    const user = await prisma.user.create({ data: { tenantId: cafe.tenantId, email: old, name: 'Asha', role: 'ADMIN', password: await bcrypt.hash('password', 4) } });
    const { refreshToken } = await AuthService.login(old, 'password');
    await new Promise((resolve) => setTimeout(resolve, 1100));
    const email = `right-${randomUUID()}@example.com`;
    await assert.rejects(changeEmail(admin, other.tenantId, user.id, email), /not found/);
    await assert.rejects(changeEmail(admin, cafe.tenantId, user.id, `p-${platform.tenantId}@example.com`), /already has an account/);
    await changeEmail(admin, cafe.tenantId, user.id, email);
    await assert.rejects(AuthService.login(old, 'password'), /Invalid/);
    const again = await AuthService.login(email, 'password');
    await assert.rejects(AuthService.refreshToken(refreshToken));
    await new Promise((resolve) => setTimeout(resolve, 1100));
    await signOutEverywhere(admin, cafe.tenantId, user.id);
    await assert.rejects(AuthService.refreshToken(again.refreshToken));
});

test('looking at a cafe shows only that cafe, changes nothing, and ends when told', async () => {
    const { token, viewSession } = await startView(admin, cafe.tenantId);
    const items = (await (await call('/menu/items', token)).json()) as { items?: { id: string }[] };
    assert.ok(JSON.stringify(items).includes(cafe.dish.id));
    assert.ok(!JSON.stringify(items).includes(other.dish.id));
    const me = (await (await call('/auth/me', token)).json()) as Record<string, unknown>;
    assert.deepEqual([me.tenantId, me.viewing, me.role, me.platformAdmin], [cafe.tenantId, true, 'ADMIN', false]);
    assert.equal((await call(`/menu/items/${cafe.dish.id}`, token, 'DELETE')).status, 403);
    assert.ok(await prisma.menuItem.findUnique({ where: { id: cafe.dish.id } }));
    assert.equal((await call('/platform/cafes', token)).status, 403);
    await endView(admin, viewSession);
    assert.equal((await call('/menu/items', token)).status, 401);
    assert.equal(await prisma.activityLog.count({ where: { tenantId: cafe.tenantId, userName: 'Helper (support)' } }), 1);
});

test('staff can do exactly what they were given, and nobody but a super admin touches access', async () => {
    const token = signIn(admin.id, platform.tenantId);
    const at = `/cafes/${cafe.tenantId}`;
    // Empty or wrong input, so whoever is let through gets another answer than 403 and nothing changes.
    const needs: [string, string, string][] = [
        ['billing', `${at}/payments`, 'POST'], ['billing', `${at}/due-date`, 'PUT'], ['plans', `${at}/plan`, 'PUT'], ['plans', '/plans', 'POST'],
        ['cafes', `${at}/suspend`, 'POST'], ['cafes', '/cafes', 'POST'], ['announcements', '/announcements', 'POST'], ['support', `${at}/people/nobody/sign-out`, 'POST'],
    ];
    const never: [string, string][] = [[`${at}/delete`, 'POST'], [`${at}/export`, 'GET'], [`${at}/people/nobody/email`, 'PUT'], ['/settings', 'PUT'], ['/admins', 'POST'], [`/admins/${admin.id}/access`, 'PUT'], [`/admins/${admin.id}`, 'DELETE']];
    const status = async (path: string, method: string) => (await call(`/platform${path}`, token, method, method === 'GET' ? undefined : { dueDate: 'x' })).status;
    for (const permission of ['support', 'billing', 'plans', 'cafes', 'announcements']) {
        await prisma.user.update({ where: { id: admin.id }, data: { platformRole: 'SUPPORT', platformPermissions: [permission] } });
        for (const [needed, path, method] of needs) assert.equal((await status(path, method)) === 403, needed !== permission, `${permission}: ${path}`);
    }
    for (const [path, method] of never) assert.equal(await status(path, method), 403, path);

    const read = async (path: string) => (await (await call(`/platform${path}`, token)).json()) as Record<string, any>;
    await prisma.user.update({ where: { id: admin.id }, data: { platformPermissions: [] } });
    assert.equal((await read(at)).payments, null);
    assert.equal((await read('/insights')).months[0].income, null);
    await prisma.user.update({ where: { id: admin.id }, data: { platformPermissions: ['billing'] } });
    assert.ok(Array.isArray((await read(at)).payments));
    await prisma.user.update({ where: { id: admin.id }, data: { platformRole: 'OWNER', platformPermissions: [] } });
});

test('an announcement reaches the chosen cafes until it ends', async () => {
    const message = `Maintenance ${randomUUID()}`;
    const seen = async (id: string) => (await noticesFor(id, false)).announcements.some((row) => row.message === message);
    await assert.rejects(createAnnouncement(admin, { message, tenantIds: [] }), /at least one cafe/);
    await assert.rejects(createAnnouncement(admin, { message, tenantIds: ['nope'] }), /not found/);
    const row = (await createAnnouncement(admin, { message, tenantIds: [cafe.tenantId] })).find((entry) => entry.message === message)!;
    assert.deepEqual([await seen(cafe.tenantId), await seen(other.tenantId)], [true, false]);
    await endAnnouncement(admin, row.id);
    assert.equal(await seen(cafe.tenantId), false);
});

test('an export has all the data of this cafe, and no secrets', async () => {
    const names = exportedModels().map((model) => model.name);
    for (const name of ['User', 'Order', 'OrderItem', 'RecipeIngredient', 'JournalLine', 'LoyaltyCard', 'SubscriptionPayment']) assert.ok(names.includes(name), name);
    await cafe.order();
    const response = await call(`/platform/cafes/${cafe.tenantId}/export`, signIn(admin.id, platform.tenantId));
    const text = await response.text();
    const data = JSON.parse(text);
    assert.deepEqual([data.Order.length, data.OrderItem.length, data.MenuItem[0].id], [1, 1, cafe.dish.id]);
    assert.ok(!/"(password|refreshToken|twoFactorSecret|recoveryCodes|tokenHash)"/.test(text));
    assert.ok(!text.includes(other.tenantId));
});

test('deleting needs a suspended cafe and its exact name, and leaves the others alone', async () => {
    const gone = await makeCafe();
    await gone.order({ paidAt: new Date(), status: 'COMPLETED' });
    await syncBooks(gone.tenantId);
    const name = (await getCafe(gone.tenantId)).name;
    await assert.rejects(deleteCafe(admin, gone.tenantId, { name }), /Suspend/);
    await suspendCafe(admin, gone.tenantId, 'Leaving');
    await assert.rejects(deleteCafe(admin, gone.tenantId, { name: 'other' }), /does not match/);
    await assert.rejects(deleteCafe(admin, platform.tenantId, { name: 'x' }), /not found/);
    await deleteCafe(admin, gone.tenantId, { name });
    assert.equal(await prisma.tenant.count({ where: { id: gone.tenantId } }), 0);
    assert.equal(await prisma.order.count({ where: { tenantId: gone.tenantId } }), 0);
    assert.equal(await prisma.journalEntry.count({ where: { tenantId: gone.tenantId } }), 0);
    assert.ok(await prisma.menuItem.findUnique({ where: { id: other.dish.id } }));
    // So that the clean-up does not look for it.
    await prisma.tenant.create({ data: { id: gone.tenantId, name, slug: name } });
});
