import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { priceOffer } from '../src/modules/order/offers';
import { LoyaltyService } from '../src/modules/loyalty/loyalty.service';
import { generateBill, joinOrders } from '../src/utils/pdf';
import { AccountingService, addDays, cleanUp, dayStart, makeCafe, OperationsService, OrderService, prisma, today } from './helpers';

type Cafe = Awaited<ReturnType<typeof makeCafe>>;
let cafe: Cafe;
let other: Cafe;
let scope: { tenantId: string };
const offer = (code: string, data: object = {}, of = cafe, branch = 0) =>
    prisma.offer.create({ data: { tenantId: of.tenantId, branchId: of.branches[branch].id, code, name: `Offer ${code}`, type: 'PERCENT', value: 10, ...data } });
const pay = (ids: string[], extra: object = {}) => OrderService.payBill(ids, { method: 'CASH_PAYMENT', userId: 'tester', ...extra }, scope);
const numbers = (orders: { totalAmount: unknown; discountAmount: unknown; offerAmount: unknown }[]) => orders.map((order) => [order.totalAmount, order.discountAmount, order.offerAmount].map(Number));
const check = async (code: string, amount = 113) => {
    const order = { id: 'x', subtotalAmount: amount, totalAmount: amount, discountAmount: 0, discountPercentage: 0, lines: [] };
    return (await priceOffer(code, { ...scope, branchId: cafe.branchId, orders: [order] })).offer.amount;
};

before(async () => {
    [cafe, other] = await Promise.all([makeCafe(2), makeCafe()]);
    scope = { tenantId: cafe.tenantId };
    await AccountingService.setup(cafe.scope, { startDate: today(), vatFrom: null, panNumber: '' });
});
after(cleanUp);

test('a coupon works only when it is on, on its days, at its branch and for a big enough bill', async () => {
    await offer('TEN');
    assert.equal(await check(' ten '), 11.3);
    await offer('FLAT', { type: 'FIXED', value: 500 });
    assert.equal(await check('FLAT'), 113, 'never more than the bill');
    await offer('OFF', { isActive: false });
    await assert.rejects(check('OFF'), /switched off/);
    await offer('SOON', { startsAt: new Date(addDays(today(), 1)) });
    await assert.rejects(check('SOON'), /starts on/);
    await offer('OVER', { endsAt: new Date(addDays(today(), -1)) });
    await assert.rejects(check('OVER'), /ended on/);
    // Both ways a day may be saved: midnight in UTC and in Nepal. The last day still counts.
    await offer('LAST', { startsAt: new Date(today()), endsAt: dayStart(today()) });
    assert.equal(await check('LAST'), 11.3);
    await offer('BIG', { minOrder: 113.01 });
    await assert.rejects(check('BIG'), /from Rs. 113.01/);
    await offer('NEXTDOOR', {}, cafe, 1);
    await assert.rejects(check('NEXTDOOR'), /no coupon/);
    await offer('FOREIGN', {}, other);
    await assert.rejects(check('FOREIGN'), /no coupon/);
    await assert.rejects(check(''), /Enter the coupon/);
    await assert.rejects(check('TEN', 0), /nothing to take off/);
});

test('a coupon is split over the bill, replaces other discounts, and the books agree', async () => {
    const saved = await offer('SAVE100', { type: 'FIXED', value: 100, minOrder: 300 });
    const [a, b, c] = [await cafe.order(), await cafe.order({ discountPercentage: 10, discountAmount: 11.3, totalAmount: 101.7 }), await cafe.order()];
    await assert.rejects(pay([a.id, b.id], { offerCode: 'SAVE100' }), /bills from/);
    const paid = await pay([a.id, b.id, c.id], { offerCode: 'save100', discountPercentage: 50 });
    assert.equal(paid.reduce((sum, order) => sum + Math.round(Number(order.totalAmount) * 100), 0), 23900);
    assert.equal(paid.reduce((sum, order) => sum + Math.round(Number(order.offerAmount) * 100), 0), 10000);
    assert.ok(paid.every((order) => order.offerCode === 'SAVE100' && order.offerId === saved.id && Number(order.discountPercentage) === 0));
    await prisma.order.updateMany({ where: { id: { in: [a.id, b.id, c.id] } }, data: { status: 'COMPLETED', completedAt: new Date() } });
    assert.ok(await cafe.healthy());

    // Undoing one order undoes the bill, and the coupon can be used again.
    const undone = await OrderService.setPayment(b.id, null, scope);
    assert.deepEqual([undone.paidAt, undone.offerCode], [null, null]);
    assert.deepEqual(numbers(await OrderService.ordersForBill([a.id, b.id, c.id], scope)), [[113, 0, 0], [113, 0, 0], [113, 0, 0]]);
    assert.ok(await cafe.healthy());
});

test('undoing one bill leaves another bill with the same coupon alone', async () => {
    const [a, b] = [await cafe.order(), await cafe.order()];
    await pay([a.id], { offerCode: 'TEN' });
    await pay([b.id], { offerCode: 'TEN' });
    await OrderService.setPayment(a.id, null, scope);
    assert.deepEqual(numbers(await OrderService.ordersForBill([b.id], scope)), [[101.7, 11.3, 11.3]]);
});

test('a full stamp card comes on top of a coupon, and undoing gives both back', async () => {
    const phone = '9800000009';
    await LoyaltyService.saveProgram(scope.tenantId, { isActive: true, stampsNeeded: 2, minSpend: 0, rewardType: 'AMOUNT', rewardValue: 20 });
    const { id } = await LoyaltyService.openCard(scope.tenantId, { phone });
    await LoyaltyService.adjust(scope.tenantId, id, { stamps: 2 }, 'tester');
    const order = await cafe.order();
    const [paid] = await pay([order.id], { offerCode: 'TEN', loyalty: { phone, useReward: true } });
    assert.deepEqual([paid.totalAmount, paid.discountAmount, paid.offerAmount, paid.rewardAmount].map(Number), [81.7, 31.3, 11.3, 20]);
    const text = (await generateBill(joinOrders([paid]))).length;
    assert.ok(text > 1000);
    const undone = await OrderService.setPayment(order.id, null, scope);
    assert.deepEqual(numbers([undone]), [[113, 0, 0]]);
    assert.equal((await prisma.loyaltyCard.findUniqueOrThrow({ where: { id } })).stamps, 2);
});

test('a deleted offer keeps its code on old bills, and those can still be undone', async () => {
    const row = await offer('GONE');
    const order = await cafe.order();
    await pay([order.id], { offerCode: 'GONE' });
    const listed = (await OperationsService.list('offers', cafe.scope, cafe.branchId)).find((entry) => entry.id === row.id);
    assert.equal(listed._count.orders, 1);
    await prisma.offer.delete({ where: { id: row.id } });
    const [kept] = await OrderService.ordersForBill([order.id], scope);
    assert.deepEqual([kept.offerCode, kept.offerId, Number(kept.totalAmount)], ['GONE', null, 101.7]);
    assert.equal(Number((await OrderService.setPayment(order.id, null, scope)).totalAmount), 113);
});
