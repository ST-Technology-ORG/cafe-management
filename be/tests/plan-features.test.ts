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
import { Feature, FEATURE_KEYS, includedIn } from '../src/utils/features';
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

/** Requests for each thing a plan can leave out. A module's own ones stay open when only its parts are out. */
const doors = (): Record<Feature, [string, string, object?][]> => ({
    qrOrdering: [['/orders', 'POST', { branchId: cafe.branchId }]],
    voice: [[`/voice/${cafe.branchId}/assist`, 'POST', {}]],
    reservations: [['/operations/reservations', 'GET']],
    offers: [['/operations/offers', 'GET'], ['/operations/offers', 'POST', {}]],
    loyalty: [['/loyalty/cards', 'GET']],
    inventory: [['/operations/inventory', 'GET'], ['/operations/low-stock', 'GET'], ['/operations/starter/inventory', 'POST', {}]],
    'inventory.purchases': [['/operations/purchases', 'GET'], ['/operations/purchases', 'POST', {}], ['/operations/purchases/x/status', 'PUT', {}]],
    'inventory.suppliers': [['/operations/suppliers', 'POST', {}]],
    'inventory.recipes': [['/operations/recipes', 'GET'], ['/operations/recipes', 'POST', {}]],
    accounting: [['/accounting/settings', 'GET'], ['/accounting/overview', 'GET'], ['/accounting/accounts', 'GET'], ['/accounting/payables', 'GET'], ['/accounting/counts', 'GET']],
    'accounting.expenses': [['/operations/expenses', 'GET'], ['/accounting/expense-categories', 'GET']],
    'accounting.owed': [['/accounting/receivables', 'GET'], ['/accounting/receivables/x/write-off', 'POST', {}]],
    'accounting.journal': [['/accounting/journal', 'GET'], ['/accounting/journal', 'POST', {}], ['/accounting/journal/x/reverse', 'POST', {}]],
    'accounting.accounts': [['/accounting/accounts', 'POST', {}], ['/accounting/accounts/x', 'PUT', {}], ['/accounting/accounts/x/ledger', 'GET']],
    'accounting.reports': [['/accounting/reports/profit-loss', 'GET'], ['/accounting/reports/vat', 'GET']],
    reports: [],
    'reports.sales': [['/admin/reports/overview', 'GET']],
    'reports.customers': [['/operations/customers', 'GET']],
    profit: [],
    'profit.dishes': [['/insights/profit', 'GET']],
    'profit.buying': [['/insights/buying', 'GET']],
    alerts: [['/insights/alerts', 'GET']],
    ai: [['/insights/assistant', 'GET']],
    'ai.ask': [['/insights/ask', 'POST', {}]],
    'ai.summary': [['/insights/settings', 'PUT', {}]],
    'ai.menuPhoto': [['/insights/menu-photo', 'POST', {}], ['/insights/menu-photo/save', 'POST', {}]],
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
    const closed = async (keys = FEATURE_KEYS) => {
        const answers: { feature: Feature; path: string; code?: string }[] = [];
        // Feature by feature, because the server has one database connection.
        for (const feature of keys) answers.push(...(await Promise.all(all[feature].map(async ([path, method, body]) => ({ feature, path, code: (await call(path, method, body)).body.code as string | undefined })))));
        return answers.filter((answer) => answer.code === 'NOT_IN_PLAN');
    };
    assert.deepEqual(await closed(), []);
    for (const feature of FEATURE_KEYS) {
        await setFeatures(FEATURE_KEYS.filter((key) => key !== feature));
        // A part is only tried on its own module: a door that hangs on the wrong module shows when that whole module is out.
        const [module, part] = feature.split('.');
        const shut = await closed(part ? FEATURE_KEYS.filter((key) => key.split('.')[0] === module) : FEATURE_KEYS);
        // A module takes its parts along.
        const out = FEATURE_KEYS.filter((key) => key === feature || key.startsWith(`${feature}.`));
        assert.deepEqual(shut.map((answer) => answer.path), out.flatMap((key) => all[key].map(([path]) => path)), feature);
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

test('parts follow their module, and a module that is only parts goes with the last one', async () => {
    const has = async () => (await listPlans()).find((plan) => plan.id === planId)!.features;
    await setFeatures(['accounting', 'accounting.expenses', 'inventory.recipes', 'reports', 'ai', 'ai.menuPhoto']);
    assert.deepEqual(await has(), ['accounting', 'accounting.expenses', 'ai', 'ai.menuPhoto']);
    assert.equal((await call('/insights/assistant')).body.code, 'NOT_IN_PLAN');
    assert.equal((await call('/accounting/settings')).status, 200);
    assert.match((await call('/accounting/journal')).body.error, /^The journal: not in your plan/);

    // Plans saved before there were parts have all parts of what they include, and none of the rest.
    const old = includedIn(['accounting']);
    assert.ok(old.includes('inventory.recipes') && old.includes('ai.ask') && !old.some((key) => key.startsWith('accounting')));

    await setFeatures(['accounting']);
    await setFeatures(['inventory', 'inventory.recipes', 'inventory.suppliers']);
    const log = await prisma.platformActivity.findMany({ where: { userId: admin.id, action: 'plan' }, orderBy: { createdAt: 'desc' }, take: 2 });
    assert.match(log[0].summary, /now with Stock and recipes \(without Purchases\), now without Accounting$/);
    assert.match(log[1].summary, /now without Expenses and The AI manager$/);
});
