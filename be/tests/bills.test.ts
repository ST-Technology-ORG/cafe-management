import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { generateBill, joinOrders } from '../src/utils/pdf';
import { AccountingService, cleanUp, makeCafe, OrderService, prisma, today } from './helpers';

type Cafe = Awaited<ReturnType<typeof makeCafe>>;
let cafe: Cafe;
let scope: { tenantId: string };
let tableId: string;
const pay = (ids: string[], discountPercentage?: number) => OrderService.payBill(ids, { method: 'CASH_PAYMENT', userId: 'tester', discountPercentage }, scope);

before(async () => {
    cafe = await makeCafe(2);
    scope = { tenantId: cafe.tenantId };
    tableId = (await prisma.table.create({ data: { ...scope, branchId: cafe.branchId, label: '1' } })).id;
    await AccountingService.setup(cafe.scope, { startDate: today(), vatFrom: null, panNumber: '' });
});
after(cleanUp);

test('two orders at a table are one bill with one discount, and the books agree', async () => {
    const momo = await cafe.order({ tableId, status: 'COMPLETED', completedAt: new Date(), subtotalAmount: 99.99, totalAmount: 99.99 });
    const coke = await cafe.order({ tableId, status: 'PENDING' });
    await cafe.order({ tableId, status: 'CANCELLED' });
    const bill = await OrderService.billOrders(coke.id, scope);
    assert.deepEqual(bill.map((order) => order.id), [momo.id, coke.id]);

    const joined = joinOrders(bill);
    assert.deepEqual([joined.orderItems.length, joined.orderItems[0].quantity, Number(joined.totalAmount)], [1, 2, 212.99]);
    assert.equal((await generateBill(joined, null)).subarray(0, 4).toString(), '%PDF');
    assert.equal(await cafe.balance('RECEIVABLE'), 99.99);

    const paid = await pay([momo.id, coke.id], 10);
    assert.deepEqual(paid.map((order) => Number(order.totalAmount)), [89.99, 101.7]);
    assert.equal(paid[0].paidAt?.getTime(), paid[1].paidAt?.getTime());
    assert.equal(await cafe.balance('CASH'), 191.69);
    assert.equal(await cafe.balance('RECEIVABLE'), 0);
    assert.ok(await cafe.healthy());

    // The table is free again: a new guest starts a new bill, and the old one can still be printed.
    const next = await cafe.order({ tableId });
    assert.equal((await OrderService.billOrders(next.id, scope)).length, 1);
    assert.equal((await OrderService.billOrders(momo.id, scope)).length, 2);
});

test('a bill is paid whole or not at all, and only once', async () => {
    const [a, b] = [await cafe.order(), await cafe.order({ status: 'CANCELLED' })];
    await assert.rejects(pay([a.id, b.id]), /already paid or cancelled/);
    assert.equal((await OrderService.getOrder(a.id)).paidAt, null);
    const both = await Promise.allSettled([pay([a.id]), pay([a.id])]);
    assert.equal(both.filter((result) => result.status === 'fulfilled').length, 1);
});

test('orders keep their own discount unless one is given, and a wrong one is refused', async () => {
    const order = await cafe.order({ totalAmount: 100, discountAmount: 13, discountPercentage: 11.5 });
    await assert.rejects(pay([order.id], 101), /between 0 and 100/);
    await assert.rejects(pay([order.id], Number('abc')), /valid number/);
    assert.equal(Number((await pay([order.id]))[0].totalAmount), 100);
});

test('other cafes and other branches cannot be reached', async () => {
    const order = await cafe.order({ tableId });
    const elsewhere = await cafe.order({ branchId: cafe.branches[1].id });
    await assert.rejects(OrderService.billOrders(order.id, { tenantId: 'other' }), /not found/);
    await assert.rejects(OrderService.payBill([order.id], { method: 'CASH_PAYMENT', userId: 'x' }, { tenantId: cafe.tenantId, branchIds: [cafe.branches[1].id] } as never), /not found/);
    await assert.rejects(pay([order.id, elsewhere.id]), /different branches/);
    await assert.rejects(OrderService.payBill([], { method: 'CASH_PAYMENT', userId: 'x' }, scope), /Choose the orders/);
});
