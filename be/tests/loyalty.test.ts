import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { cleanPhone, LoyaltyService, rewardAmount, spreadReward } from '../src/modules/loyalty/loyalty.service';
import { AccountingService, cleanUp, makeCafe, OrderService, prisma, today } from './helpers';

type Cafe = Awaited<ReturnType<typeof makeCafe>>;
let cafe: Cafe;
let other: Cafe;
let scope: { tenantId: string };
const PHONE = '9800000001';
const pay = (ids: string[], loyalty?: object, discountPercentage?: number) =>
    OrderService.payBill(ids, { method: 'CASH_PAYMENT', userId: 'tester', discountPercentage, loyalty: loyalty as never }, scope);
const card = async (phone = PHONE) => prisma.loyaltyCard.findUnique({ where: { tenantId_phone: { ...scope, phone } } });
const program = (data: object = {}) => LoyaltyService.saveProgram(scope.tenantId, { isActive: true, stampsNeeded: 2, minSpend: 50, rewardType: 'ITEM', rewardItem: 'momo', ...data });

const line = (totalAmount: number, lines: { name: string; price: number }[] = [], subtotalAmount = totalAmount) => ({ id: 'x', subtotalAmount, totalAmount, discountAmount: subtotalAmount - totalAmount, discountPercentage: 0, lines });

test('rewards never take off more than the bill, and are split to the paisa', () => {
    const bill = [line(100, [{ name: 'Coke', price: 100 }]), line(90, [{ name: 'Momo', price: 50 }, { name: 'MOMO ', price: 100 }], 100)];
    assert.equal(rewardAmount({ rewardType: 'ITEM', rewardValue: 0, rewardItem: 'Momo' }, bill), 90);
    assert.equal(rewardAmount({ rewardType: 'ITEM', rewardValue: 0, rewardItem: 'Tea' }, bill), 0);
    assert.equal(rewardAmount({ rewardType: 'AMOUNT', rewardValue: 500, rewardItem: null }, bill), 190);
    assert.equal(rewardAmount({ rewardType: 'PERCENT', rewardValue: 10, rewardItem: null }, bill), 19);
    for (const [totals, reward] of [[[33.33, 33.33, 33.34], 10], [[0, 0.01, 0.02], 0.02], [[99.99, 113], 212.99]] as [number[], number][]) {
        const shares = spreadReward(totals.map((totalAmount) => ({ totalAmount })), reward);
        assert.equal(shares.reduce((sum, share) => sum + Math.round(share * 100), 0), Math.round(reward * 100));
        assert.ok(shares.every((share, index) => share >= 0 && share <= totals[index]!));
    }
});

test('a phone number is the same card however it is typed', () => {
    assert.equal(cleanPhone('+977 980-000 0001'), PHONE);
    assert.equal(cleanPhone('9800000001'), PHONE);
    assert.throws(() => cleanPhone('12'), /full phone number/);
});

before(async () => {
    [cafe, other] = await Promise.all([makeCafe(), makeCafe()]);
    scope = { tenantId: cafe.tenantId };
    await AccountingService.setup(cafe.scope, { startDate: today(), vatFrom: null, panNumber: '' });
});
after(cleanUp);

test('nothing happens while stamp cards are off', async () => {
    const order = await cafe.order();
    const [paid] = await pay([order.id], { phone: PHONE });
    assert.equal(paid.loyaltyEventId, null);
    assert.equal(await card(), null);
});

test('stamps are earned per bill, a full card pays for the free dish, and the books agree', async () => {
    await program();
    const [a, b, small] = [await cafe.order(), await cafe.order(), await cafe.order({ subtotalAmount: 20, totalAmount: 20 })];
    await pay([a.id, b.id], { phone: `+977 ${PHONE}`, name: 'Sita' });
    assert.deepEqual([(await card())!.stamps, (await card())!.name], [1, 'Sita']);
    await pay([small.id], { phone: PHONE });
    assert.equal((await card())!.stamps, 1, 'too small a bill gives no stamp');
    await assert.rejects(pay([(await cafe.order()).id], { phone: PHONE, useReward: true }), /not full/);
    await pay([(await cafe.order()).id], { phone: PHONE });
    assert.equal((await card())!.stamps, 2);

    const bill = [await cafe.order(), await cafe.order()];
    const preview = await LoyaltyService.preview(scope.tenantId, PHONE, (await OrderService.ordersForBill(bill.map((o) => o.id), scope)).map((o) => OrderService.billOrder(o, 10)));
    assert.deepEqual([preview.reward, preview.canUse], [101.7, true]);
    const paid = await pay(bill.map((o) => o.id), { phone: PHONE, useReward: true }, 10);
    assert.equal(paid.reduce((sum, order) => sum + Number(order.totalAmount), 0).toFixed(2), '101.70');
    assert.equal(paid.reduce((sum, order) => sum + Number(order.rewardAmount), 0).toFixed(2), '101.70');
    assert.equal(paid[0].customerPhone, PHONE);
    assert.deepEqual([(await card())!.stamps, (await card())!.rewardsUsed], [1, 1]);
    assert.ok(await cafe.healthy());

    // Undoing one order puts the whole bill, its price and the card back.
    await OrderService.setPayment(bill[0].id, null, scope);
    const again = await OrderService.ordersForBill(bill.map((o) => o.id), scope);
    assert.deepEqual(again.map((order) => [order.paidAt, Number(order.totalAmount), Number(order.discountAmount), Number(order.rewardAmount)]), [[null, 101.7, 11.3, 0], [null, 101.7, 11.3, 0]]);
    assert.deepEqual([(await card())!.stamps, (await card())!.rewardsUsed], [2, 0]);
    await assert.rejects(OrderService.setPayment(bill[0].id, null, scope), /not marked as paid/);
    assert.ok(await cafe.healthy());
});

test('a full card pays for one bill only, even at two tills at once', async () => {
    await program();
    const { id } = await LoyaltyService.openCard(scope.tenantId, { phone: '9800000002' });
    await LoyaltyService.adjust(scope.tenantId, id, { stamps: 2, note: 'Paper card' }, 'tester');
    const bills = [await cafe.order(), await cafe.order()];
    const results = await Promise.allSettled(bills.map((order) => pay([order.id], { phone: '9800000002', useReward: true })));
    assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
    const orders = await OrderService.ordersForBill(bills.map((order) => order.id), scope);
    assert.equal(orders.filter((order) => order.paidAt).length, 1);
});

test('settings are checked, and other cafes cannot reach a card', async () => {
    await assert.rejects(program({ stampsNeeded: 1 }), /2 to 50/);
    await assert.rejects(program({ rewardItem: 'Pizza' }), /not on your menu/);
    await assert.rejects(program({ rewardType: 'PERCENT', rewardValue: 101 }), /1 to 100/);
    const mine = (await card())!;
    await assert.rejects(LoyaltyService.adjust(other.tenantId, mine.id, { stamps: 1 }, 'x'), /Card not found/);
    await assert.rejects(LoyaltyService.adjust(scope.tenantId, mine.id, { stamps: -50 }, 'x'), /not have that many/);
    assert.equal((await LoyaltyService.cards(other.tenantId)).count, 0);
    assert.equal((await LoyaltyService.history(other.tenantId, mine.id)).length, 0);
});
