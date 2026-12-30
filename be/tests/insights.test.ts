import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { AddressInfo } from 'node:net';
import { after, before, beforeEach, test } from 'node:test';
import express from 'express';
import jwt from 'jsonwebtoken';
import { ai, aiUsage, askManager, morningSummary, runMornings, saveAiSettings, snapshot } from '../src/modules/insights/ai';
import { findAlerts } from '../src/modules/insights/alerts';
import { buyingList, forecast, roundUp } from '../src/modules/insights/buying';
import insightsRoutes from '../src/modules/insights/insights.routes';
import { imageType, readMenuPhotos, saveMenuDishes } from '../src/modules/insights/menu-photo';
import { dishProfit, priceFor } from '../src/modules/insights/profit';
import { mailer } from '../src/utils/mailer';
import { addDays, cleanUp, dayStart, makeCafe, prisma, today } from './helpers';

type Cafe = Awaited<ReturnType<typeof makeCafe>>;
const real = { run: ai.run, isOn: ai.isOn, mailer: { ...mailer } };
const plans: string[] = [];
let cafe: Cafe;
let other: Cafe;
let scope: { tenantId: string; branchId: string };
let staff: string;
let flour: string;
let asked: { user: string; images?: unknown[] }[] = [];
let answer: unknown;
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
/** An order of so many plates of Momo, some days ago at noon in Nepal. */
const sold = (daysBack: number, plates: number, data: object = {}) =>
    cafe.order({
        status: 'COMPLETED', createdAt: new Date(dayStart(addDays(today(), -daysBack)).getTime() + 12 * 3_600_000), subtotalAmount: 113 * plates, totalAmount: 113 * plates,
        orderItems: { create: [{ menuItemId: cafe.dish.id, quantity: plates, price: 113 }] }, paidAt: new Date(), completedAt: new Date(), ...data,
    });
const received = (inventoryItemId: string, unitCost: number, daysBack: number) =>
    prisma.purchase.create({ data: { ...scope, inventoryItemId, quantity: 1, unitCost, status: 'RECEIVED', purchaseDate: new Date(), receivedAt: new Date(Date.now() - daysBack * 86_400_000) } });

before(async () => {
    [cafe, other] = await Promise.all([makeCafe(), makeCafe()]);
    scope = { tenantId: cafe.tenantId, branchId: cafe.branchId };
    staff = (await prisma.user.create({ data: { tenantId: cafe.tenantId, email: `s-${cafe.tenantId}@example.com`, name: 'Ram', role: 'EMPLOYEE', password: 'x' } })).id;
    await prisma.user.create({ data: { tenantId: cafe.tenantId, email: `o-${cafe.tenantId}@example.com`, name: 'Asha', role: 'ADMIN', password: 'x' } });
    flour = (await prisma.inventoryItem.create({ data: { ...scope, name: 'Flour', unit: 'kg', quantity: 1, reorderLevel: 0.5, unitCost: 100 } })).id;
    await prisma.recipe.create({ data: { ...scope, menuItemId: cafe.dish.id, ingredients: { create: [{ inventoryItemId: flour, quantity: 200, unit: 'gram' }] } } });
});
beforeEach(() => {
    asked = [];
    answer = { answer: 'Fine.', steps: [], questions: [] };
    ai.isOn = () => true;
    ai.run = async (prompt) => (asked.push(prompt), answer);
});
after(async () => {
    Object.assign(ai, { run: real.run, isOn: real.isOn });
    Object.assign(mailer, real.mailer);
    await prisma.purchase.deleteMany({ where: { tenantId: cafe.tenantId } });
    await prisma.subscription.deleteMany({ where: { planId: { in: plans } } });
    await prisma.plan.deleteMany({ where: { id: { in: plans } } });
    await cleanUp();
});

test('a price leaves the wanted share as profit, in steps of 5 rupees', () => {
    assert.deepEqual([priceFor(35, 65), priceFor(35.1, 65), priceFor(70, 65), priceFor(35, 65, 1.13)], [100, 105, 200, 115]);
});

test('the forecast knows Saturdays, growth, and when there is too little to go on', () => {
    const now = '2026-12-30';
    const history = (days: number, plates: (day: string) => number) => new Map(Array.from({ length: days }, (_, index) => addDays(now, -index - 1)).map((day) => [day, plates(day)]));
    const saturday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay() === 6;
    const weekly = history(42, (day) => (saturday(day) ? 30 : 10));
    const start = addDays(now, -42);
    // Two of the last 14 days are Saturdays: (2 x 30 + 12 x 10) / 14 = 12.857
    assert.ok(Math.abs(forecast(weekly, start, '2027-01-02', now) - (0.6 * 30 + 0.4 * 12.857)) < 0.01);
    assert.ok(Math.abs(forecast(weekly, start, '2026-12-31', now) - (0.6 * 10 + 0.4 * 12.857)) < 0.01);
    assert.equal(forecast(new Map([[addDays(now, -1), 6]]), addDays(now, -3), addDays(now, 1), now), 2);
    assert.equal(forecast(new Map(), now, addDays(now, 1), now), 0);
    assert.deepEqual([roundUp(1.01, 'kg'), roundUp(1, 'kg'), roundUp(0.1 + 0.2, 'litre'), roundUp(2.1, 'packet'), roundUp(-3, 'kg') <= 0], [1.25, 1, 0.5, 3, true]);
});

test('profit uses what the ingredients cost now, and says which got dearer', async () => {
    await sold(2, 4);
    await sold(3, 2, { totalAmount: 113, discountAmount: 113 });
    let [row] = (await dishProfit(scope)).rows;
    // 200 g of flour at Rs. 100 a kg
    assert.deepEqual([row.cost, row.sold, row.profitEach, row.profit, row.margin, row.suggestedPrice], [20, 6, 93, 452 + 113 - 120, 82, null]);
    await received(flour, 100, 5);
    await received(flour, 300, 1);
    [row] = (await dishProfit(scope)).rows;
    assert.deepEqual([row.cost, row.costBefore, row.margin, row.risen, row.suggestedPrice], [60, 20, 47, [{ name: 'Flour', percent: 200 }], 175]);
    const free = await prisma.inventoryItem.create({ data: { ...scope, name: 'Chutney', unit: 'kg' } });
    const { id: recipeId } = await prisma.recipe.findUniqueOrThrow({ where: { menuItemId: cafe.dish.id } });
    await prisma.recipeIngredient.create({ data: { recipeId, inventoryItemId: free.id, quantity: 1 } });
    [row] = (await dishProfit(scope)).rows;
    assert.deepEqual([row.unknown, row.margin, row.profit], [['Chutney'], null, null]);
    await prisma.recipeIngredient.deleteMany({ where: { inventoryItemId: free.id } });
    await prisma.inventoryItem.delete({ where: { id: free.id } });
    assert.equal((await dishProfit({ tenantId: other.tenantId, branchId: other.branchId })).rows.length, 0);
});

test('the buying list covers the forecast, and leaves out what is there or on its way', async () => {
    // Six plates in three days: two a day, 0.4 kg of flour, and 15% spare.
    const list = await buyingList(scope, 5);
    assert.equal(list.historyDays, 3);
    assert.equal(list.expected[0].plates, 10);
    const [row] = list.rows;
    // 2 kg needed x 1.15 + 0.5 kept - 1 there = 1.8, in quarters
    assert.deepEqual([row.name, row.needed, row.buy, row.cost, row.urgent], ['Flour', 2, 2, 600, true]);
    await prisma.purchase.create({ data: { ...scope, inventoryItemId: flour, quantity: 2, unitCost: 100, status: 'ORDERED', purchaseDate: new Date() } });
    assert.equal((await buyingList(scope, 5)).rows.length, 0);
});

test('alerts name what happened and who did it, and leave normal things alone', async () => {
    // The half price given in an earlier test, and nothing else.
    assert.deepEqual((await findAlerts(scope)).alerts.map((alert) => alert.title), ['50% discount']);
    const cancel = (previous: 'READY' | 'PENDING') => cafe.order({ status: 'CANCELLED', cancellationRequestedAt: new Date(), cancellationRequestedBy: staff, cancellationPreviousStatus: previous });
    await cancel('READY');
    for (let count = 0; count < 4; count++) await cancel('PENDING');
    await sold(1, 2, { totalAmount: 90.4, discountAmount: 135.6, paidBy: staff });
    // A coupon and a stamp card are the owner's own offers.
    await sold(1, 2, { totalAmount: 0, discountAmount: 226, offerAmount: 126, rewardAmount: 100, paidBy: staff });
    await prisma.activityLog.create({ data: { ...scope, userId: staff, userName: 'Ram', area: 'payments', summary: 'Undid the payment of order #1, Rs. 113' } });
    await sold(1, 1, { paidAt: null, completedAt: new Date(Date.now() - 20 * 3_600_000) });
    const account = await prisma.account.create({ data: { tenantId: cafe.tenantId, code: '1', name: 'Cash in hand', type: 'ASSET' } });
    const counted = (amount: number) => prisma.cashCount.create({ data: { ...scope, accountId: account.id, date: new Date(today()), expected: 5000, counted: amount, createdBy: staff } });
    await counted(3500);
    await counted(4950);
    await counted(5200);
    const { alerts, people } = await findAlerts(scope);
    assert.deepEqual(alerts.map((alert) => `${alert.kind} ${alert.level}`).sort(), ['CANCELLED high', 'CANCELLED high', 'CASH high', 'DISCOUNT high', 'DISCOUNT high', 'UNDONE medium', 'UNPAID medium']);
    assert.deepEqual([people[0].name, people[0].cancelled, people[0].discountValue, people[0].undone, people[0].cashShort], ['Ram', 5, 135.6, 1, 1550]);
    assert.equal((await findAlerts({ tenantId: other.tenantId })).alerts.length, 0);
});

test('the AI sees numbers of this branch only, and nothing about customers', async () => {
    await sold(1, 1, { customerName: 'Secret Guest', customerPhone: '9811111111' });
    await prisma.menuItem.create({ data: { tenantId: other.tenantId, branchId: other.branchId, name: 'Foreign Dish', price: 10 } });
    const text = JSON.stringify(await snapshot(scope.tenantId, scope.branchId));
    assert.ok(text.includes('Momo') && text.includes('Flour'));
    assert.ok(!/Secret Guest|9811111111|Foreign Dish/.test(text));
    assert.ok(text.length < 40_000);
});

test('questions are counted up to the limit of the plan, and failed ones are given back', async () => {
    const plan = await prisma.plan.create({ data: { name: 'AI test', slug: `test-${randomUUID()}`, isActive: false, aiMonthlyLimit: 3 } });
    plans.push(plan.id);
    await prisma.subscription.create({ data: { tenantId: scope.tenantId, planId: plan.id } });
    const ask = (question: unknown = 'Why?') => askManager(scope.tenantId, scope.branchId, { question, history: [{ question: 'a', answer: 'b' }, 'junk'] });
    await assert.rejects(ask(''), /Write a question/);
    answer = { answer: ' Sales fell. ', steps: ['Call', 5, ''], questions: 'none' };
    assert.deepEqual(await ask(), { answer: 'Sales fell.', steps: ['Call'], questions: [] });
    ai.run = async () => Promise.reject(new Error('secret path /home/x'));
    await assert.rejects(ask(), (error: Error) => /did not answer/.test(error.message) && !/home/.test(error.message));
    answer = { answer: 'Fine.' };
    ai.run = async () => answer;
    assert.equal((await aiUsage(scope.tenantId)).used, 1);
    const many = await Promise.allSettled([ask(), ask(), ask(), ask()]);
    assert.equal(many.filter((result) => result.status === 'fulfilled').length, 2);
    await assert.rejects(ask(), /3 AI uses a month/);
    await prisma.plan.update({ where: { id: plan.id }, data: { aiMonthlyLimit: null } });
    await ask();
});

test('a menu photo becomes a list to check, and saving adds only what is new', async () => {
    assert.deepEqual([imageType(PNG), imageType(Buffer.from('<svg onload=x>')), imageType(Buffer.alloc(0))], ['image/png', null, null]);
    await assert.rejects(readMenuPhotos(scope, [Buffer.from('%PDF-1.4')]), /JPG, PNG or WebP/);
    answer = { dishes: [{ name: ' Milk  Tea ', category: 'Hot Drinks', price: 30, description: '' }, { name: 'milk tea', category: 'x', price: 99 }, { name: 'momo', category: 'Momo', price: 150 }, { name: 'Sukuti', category: '', price: -5 }, null, { price: 5 }] };
    const { dishes } = await readMenuPhotos(scope, [PNG]);
    assert.equal(asked[0].images?.length, 1);
    assert.deepEqual(dishes.map((dish) => [dish.name, dish.category, dish.price, dish.exists]), [['Milk Tea', 'Hot Drinks', 30, false], ['momo', 'Momo', 150, true], ['Sukuti', 'Other', 0, false]]);
    await assert.rejects(saveMenuDishes(scope, dishes), /Enter a price for Sukuti/);
    await prisma.category.create({ data: { ...scope, name: 'HOT DRINKS' } });
    const both = await Promise.all([saveMenuDishes(scope, dishes.slice(0, 2)), saveMenuDishes(scope, dishes.slice(0, 2))]);
    assert.deepEqual(both.map((result) => result.added).sort(), [0, 1]);
    assert.equal((await prisma.menuItem.findFirstOrThrow({ where: { ...scope, name: 'Milk Tea' } })).category, 'HOT DRINKS');
    assert.equal(Number((await prisma.menuItem.findUniqueOrThrow({ where: { id: cafe.dish.id } })).price), 113);
    await prisma.plan.updateMany({ where: { id: { in: plans } }, data: { menuItemsLimit: 2 } });
    await assert.rejects(saveMenuDishes(scope, [{ name: 'New', price: 5 }]), /room for 0 more/);
    answer = { dishes: [] };
    await assert.rejects(readMenuPhotos(scope, [PNG]), /No dishes were found/);
});

test('the morning summary is made once a day, also without AI, and emailed once', async () => {
    const sent: { to: string; text: string }[] = [];
    mailer.isConfigured = () => true;
    mailer.send = async (mail) => void sent.push(mail);
    const eight = new Date(dayStart(today()).getTime() + 8 * 3_600_000);
    const run = (at = eight) => runMornings(at, { id: scope.tenantId });
    assert.equal(await run(), 0, 'nobody asked for it');
    await assert.rejects(saveAiSettings(scope.tenantId, { morningSummary: true, language: 'fr' }), /language/);
    await saveAiSettings(scope.tenantId, { morningSummary: true, language: 'ne' });
    assert.equal(await run(new Date(dayStart(today()).getTime() + 5 * 3_600_000)), 0, 'too early');
    ai.run = async (prompt) => (asked.push(prompt), Promise.reject(new Error('down')));
    await Promise.all([run(), run()]);
    assert.deepEqual(sent.map((mail) => mail.to), [`o-${scope.tenantId}@example.com`]);
    assert.match(sent[0].text, /orders yesterday/);
    assert.match(asked[0].user, /LANGUAGE: Nepali/);
    ai.run = async () => assert.fail('it was made already');
    assert.match((await morningSummary(scope.tenantId)).text, /orders yesterday/);
});

test('managers reach only their branch, and never the alerts or the AI manager', async () => {
    const app = express().use(express.json()).use('/', insightsRoutes);
    const server = app.listen(0);
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const token = (role: string, branchIds: string[]) => jwt.sign({ id: staff, email: 'x', role, tenantId: scope.tenantId, branchIds }, process.env.JWT_SECRET!, { expiresIn: '5m' });
    const status = async (path: string, auth: string, method = 'GET') => (await fetch(base + path, { method, headers: { authorization: `Bearer ${auth}`, 'content-type': 'application/json' }, body: method === 'GET' ? undefined : '{}' })).status;
    const manager = token('MANAGER', [scope.branchId]);
    const at = `?branchId=${scope.branchId}`;
    assert.deepEqual([await status(`/profit${at}`, manager), await status(`/buying${at}`, manager)], [200, 200]);
    assert.deepEqual([await status(`/alerts${at}`, manager), await status('/assistant', manager), await status('/ask', manager, 'POST')], [403, 403, 403]);
    assert.equal(await status(`/profit${at}`, token('MANAGER', [])), 404);
    assert.equal(await status(`/profit${at}`, token('EMPLOYEE', [scope.branchId])), 403);
    const owner = token('ADMIN', []);
    assert.deepEqual([await status(`/alerts${at}`, owner), await status(`/alerts?branchId=${other.branchId}`, owner), await status(`/profit${at}&target=95`, owner), await status('/profit', owner)], [200, 404, 400, 400]);
    server.close();
});
