import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { AddressInfo } from 'node:net';
import { after, before, test } from 'node:test';
import express from 'express';
import jwt from 'jsonwebtoken';
import accountingRoutes from '../src/modules/accounting/accounting.routes';
import adminRoutes from '../src/modules/admin/admin.routes';
import { AuthService } from '../src/modules/auth/auth.service';
import insightsRoutes from '../src/modules/insights/insights.routes';
import loyaltyRoutes from '../src/modules/loyalty/loyalty.routes';
import { LoyaltyService } from '../src/modules/loyalty/loyalty.service';
import menuRoutes from '../src/modules/menu/menu.routes';
import operationsRoutes from '../src/modules/operations/operations.routes';
import orderRoutes from '../src/modules/order/order.routes';
import staffRoutes from '../src/modules/staff/staff.routes';
import settingsRoutes from '../src/modules/settings/settings.routes';
import { changePlan, createPlan, listPlans, updatePlan } from '../src/modules/platform/billing';
import { PlatformAdmin } from '../src/modules/platform/platform.common';
import voiceRoutes from '../src/modules/voice/voice.routes';
import { Feature, FEATURE_KEYS } from '../src/utils/features';
import { cleanUp, makeCafe, OrderService, prisma } from './helpers';

type Cafe = Awaited<ReturnType<typeof makeCafe>>;
const admin: PlatformAdmin = { id: `test-${randomUUID()}`, name: 'Tester', role: 'OWNER' };
let cafe: Cafe;
let other: Cafe;
let planId: string;
let userId: string;
let base: string;
const app = express().use(express.json())
    .use('/accounting', accountingRoutes).use('/admin', adminRoutes).use('/insights', insightsRoutes).use('/loyalty', loyaltyRoutes).use('/menu', menuRoutes).use('/operations', operationsRoutes)
    .use('/orders', orderRoutes).use('/staff', staffRoutes).use('/settings', settingsRoutes).use('/voice', voiceRoutes);
let server: ReturnType<typeof app.listen>;
const call = async (path: string, method = 'GET', body?: object, tenantId = cafe.tenantId) => {
    const token = jwt.sign({ id: userId, email: 'x', role: 'ADMIN', tenantId }, process.env.JWT_SECRET!, { expiresIn: '5m' });
    const response = await fetch(base + path, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
    return { status: response.status, body: (await response.json()) as Record<string, any> };
};
const setFeatures = (features: Feature[]) => updatePlan(admin, planId, { name: 'Test plan', features });

/** One request for each thing a plan can leave out. */
const doors = (): Record<Feature, [string, string, object?][]> => ({
    qrOrdering: [['/orders', 'POST', { branchId: cafe.branchId }]],
    voice: [[`/voice/${cafe.branchId}/assist`, 'POST', {}]],
    reservations: [['/operations/reservations', 'GET']],
    offers: [['/operations/offers', 'GET'], ['/operations/offers', 'POST', {}]],
    loyalty: [['/loyalty/cards', 'GET']],
    inventory: [['/operations/inventory', 'GET'], ['/operations/purchases', 'GET'], ['/operations/recipes', 'GET'], ['/operations/low-stock', 'GET'], ['/operations/suppliers', 'POST', {}], ['/operations/starter/inventory', 'POST', {}]],
    accounting: [['/accounting/settings', 'GET'], ['/operations/expenses', 'GET']],
    reports: [['/admin/reports/overview', 'GET'], ['/operations/customers', 'GET']],
    profit: [['/insights/profit', 'GET'], ['/insights/buying', 'GET']],
    alerts: [['/insights/alerts', 'GET']],
    ai: [['/insights/ask', 'POST', {}], ['/insights/menu-photo', 'POST', {}], ['/insights/menu-photo/save', 'POST', {}]],
    roles: [['/settings/roles', 'GET'], ['/settings/roles', 'PUT', {}]],
    activityLog: [['/settings/activity', 'GET']],
});

before(async () => {
    [cafe, other] = await Promise.all([makeCafe(), makeCafe()]);
    userId = (await prisma.user.create({ data: { tenantId: cafe.tenantId, email: `f-${cafe.tenantId}@example.com`, name: 'Asha', role: 'ADMIN', password: 'x' } })).id;
    planId = (await prisma.plan.create({ data: { name: 'Test plan', slug: `test-${randomUUID()}` } })).id;
    await changePlan(admin, cafe.tenantId, planId);
    server = app.listen(0);
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
after(async () => {
    server?.close();
    await prisma.platformActivity.deleteMany({ where: { userId: admin.id } });
    await prisma.subscription.deleteMany({ where: { planId } });
    await prisma.plan.deleteMany({ where: { id: planId } });
    await cleanUp();
});

test('a plan starts with every feature, and each one closes exactly its own doors', async () => {
    assert.deepEqual((await listPlans()).find((plan) => plan.id === planId)?.features, FEATURE_KEYS);
    const all = doors();
    const closed = async () => {
        const answers: { feature: Feature; path: string; code?: string }[] = [];
        // Feature by feature, because the server has one database connection.
        for (const feature of FEATURE_KEYS) answers.push(...(await Promise.all(all[feature].map(async ([path, method, body]) => ({ feature, path, code: (await call(path, method, body)).body.code as string | undefined })))));
        return answers.filter((answer) => answer.code === 'NOT_IN_PLAN');
    };
    assert.deepEqual(await closed(), []);
    for (const feature of FEATURE_KEYS) {
        await setFeatures(FEATURE_KEYS.filter((key) => key !== feature));
        const shut = await closed();
        assert.equal(shut.length, all[feature].length, feature);
        assert.ok(shut.every((answer) => answer.feature === feature), `${feature}: ${JSON.stringify(shut)}`);
    }
});

test('the smallest plan still takes orders and money, and only this cafe is limited', async () => {
    await setFeatures([]);
    const order = await call('/staff/orders', 'POST', { branchId: cafe.branchId, items: [{ menuItemId: cafe.dish.id, quantity: 1 }] });
    assert.equal(order.status, 201);
    assert.equal((await call('/staff/bills/payment', 'POST', { orderIds: [order.body.id], method: 'CASH_PAYMENT' })).status, 200);
    assert.notEqual((await call('/admin/reports/dashboard?from=2026-12-01&to=2026-12-02')).body.code, 'NOT_IN_PLAN');
    const menu = await call(`/menu/${cafe.branchId}`);
    assert.deepEqual([menu.status, menu.body.canOrder, menu.body.hasVoice], [200, false, false]);
    assert.equal((await call(`/menu/${other.branchId}`)).body.canOrder, true);
    assert.equal((await call('/operations/offers', 'GET', undefined, other.tenantId)).status, 200);
    assert.deepEqual((await AuthService.getMe(userId)).features, []);
    // Money owed needs the suppliers, even without stock.
    await setFeatures(['accounting']);
    assert.equal((await call('/operations/suppliers')).status, 200);
});

test('coupons and stamps stop with the plan, and come back as they were', async () => {
    await setFeatures(FEATURE_KEYS);
    await prisma.offer.create({ data: { tenantId: cafe.tenantId, branchId: cafe.branchId, code: 'TEN', name: 'Ten', type: 'PERCENT', value: 10 } });
    await LoyaltyService.saveProgram(cafe.tenantId, { isActive: true, stampsNeeded: 5, minSpend: 0, rewardType: 'AMOUNT', rewardValue: 20 });
    const phone = '9800000007';
    const pay = async (extra: object) => OrderService.payBill([(await cafe.order()).id], { method: 'CASH_PAYMENT', userId: 'tester', ...extra }, { tenantId: cafe.tenantId });
    const stamps = async () => (await prisma.loyaltyCard.findUnique({ where: { tenantId_phone: { tenantId: cafe.tenantId, phone } } }))?.stamps;
    await pay({ offerCode: 'TEN', loyalty: { phone } });
    assert.equal(await stamps(), 1);

    await setFeatures([]);
    await assert.rejects(pay({ offerCode: 'TEN' }), /not in your plan/);
    await pay({ loyalty: { phone } });
    assert.equal(await stamps(), 1);
    assert.equal((await LoyaltyService.program(cafe.tenantId)).isActive, false);

    await setFeatures(FEATURE_KEYS);
    await pay({ offerCode: 'TEN', loyalty: { phone } });
    assert.equal(await stamps(), 2);
});

test('features are checked and logged, and a form that does not mention them changes none', async () => {
    await assert.rejects(createPlan(admin, { name: 'X', features: ['rockets'] }), /Choose the features/);
    await setFeatures(['offers']);
    await updatePlan(admin, planId, { name: 'Renamed' });
    assert.deepEqual((await listPlans()).find((plan) => plan.id === planId)?.features, ['offers']);
    const log = await prisma.platformActivity.findMany({ where: { userId: admin.id, action: 'plan' }, orderBy: { createdAt: 'desc' }, take: 2 });
    assert.match(log[1].summary, /now without .*Stamp cards/);
    assert.doesNotMatch(log[0].summary, /now with/);
});
