import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { DashboardService } from '../src/modules/admin/dashboard.service';
import { addDays, cleanUp, dayStart, makeCafe, OrderService, prisma, today } from './helpers';

type Cafe = Awaited<ReturnType<typeof makeCafe>>;
let cafe: Cafe;
let other: Cafe;
const day = today();
const at = (hour: number, date = day) => new Date(dayStart(date).getTime() + hour * 3_600_000);
const load = (branchIds?: string[], from = day, days = 1) => DashboardService.dashboard({ tenantId: cafe.tenantId, branchIds }, from, day, days);

before(async () => {
    [cafe, other] = [await makeCafe(2), await makeCafe()];
    const [first, second] = cafe.branches;
    const waiter = await prisma.user.create({ data: { tenantId: cafe.tenantId, name: 'Sita', email: `${cafe.tenantId}@example.test`, password: 'x', role: 'EMPLOYEE' } });
    const done = { status: 'COMPLETED' as const, completedBy: waiter.id };
    // 00:30 in Nepal is still the day before in UTC, so this order shows whether the right clock is used.
    await cafe.order({ ...done, createdAt: at(0.5), guestCount: 4, customerPhone: '9800000001', customerName: 'Hari', paidAt: at(1), paymentMethod: 'ESEWA' });
    await cafe.order({ ...done, createdAt: at(0.6), orderType: 'DELIVERY', totalAmount: 100, discountAmount: 13, customerPhone: '9800000001', deliveryAddress: 'Lalitpur' });
    await cafe.order({ ...done, createdAt: at(0.7), orderType: 'TAKEAWAY', branchId: second.id, completedBy: 'someone-removed' });
    await cafe.order({ status: 'CANCELLED', createdAt: at(0.8), guestCount: 9 });
    await cafe.order({ ...done, createdAt: at(12, addDays(day, -1)), guestCount: 2, paidAt: at(13, addDays(day, -1)) });
    await prisma.expense.create({ data: { tenantId: cafe.tenantId, branchId: first.id, title: 'Rent', category: 'RENT', amount: 50, spentAt: new Date(`${day}T00:00:00Z`) } });
    const rice = await prisma.inventoryItem.create({ data: { tenantId: cafe.tenantId, branchId: first.id, name: 'Rice', unit: 'kg', quantity: 1, reorderLevel: 5, unitCost: 80 } });
    await prisma.purchase.create({ data: { tenantId: cafe.tenantId, branchId: first.id, inventoryItemId: rice.id, quantity: 2, unitCost: 80, vatAmount: 5, status: 'RECEIVED', purchaseDate: at(1), receivedAt: at(1) } });
    await other.order({ ...done, createdAt: at(0.5), guestCount: 50, customerPhone: '9800000001' });
});
after(cleanUp);

test('sales are split by dine-in, delivery and takeaway, on the Nepal day and hour', async () => {
    const data = await load();
    assert.equal(data.totals.sales, 326);
    assert.deepEqual([data.totals.orders, data.totals.completed, data.totals.cancelled], [4, 3, 1]);
    assert.deepEqual(data.byType, [{ type: 'DINE_IN', orders: 1, sales: 113 }, { type: 'DELIVERY', orders: 1, sales: 100 }, { type: 'TAKEAWAY', orders: 1, sales: 113 }]);
    assert.equal(data.byHour[0].sales, 326);
    assert.deepEqual([data.previous.sales, data.previous.orders, data.previous.guests], [113, 1, 2]);
});

test('guests leave out cancelled orders, other days and other cafes', async () => {
    const { guests } = await load();
    assert.deepEqual([guests.total, guests.counted, guests.dineInOrders], [4, 1, 1]);
});

test('top staff and top customers', async () => {
    const data = await load();
    assert.deepEqual(data.topStaff.map(({ name, orders, sales }) => [name, orders, sales]), [['Sita', 2, 213], ['Former staff', 1, 113]]);
    assert.deepEqual(data.topCustomers, [{ id: 'p:9800000001', name: 'Hari', phone: '9800000001', orders: 2, sales: 213 }]);
});

test('money in, money out and stock', async () => {
    const { finance, inventory, totals } = await load();
    assert.deepEqual([finance.received, totals.unpaid, totals.discounts], [113, 213, 13]);
    assert.deepEqual(finance.byMethod, [{ method: 'ESEWA', orders: 1, amount: 113 }]);
    assert.deepEqual([finance.purchases, finance.expenses, finance.left], [165, 50, 111]);
    assert.deepEqual(finance.transactions.map((row) => row.type).sort(), ['Expense', 'Payment', 'Purchase']);
    assert.deepEqual([inventory.items, inventory.value, inventory.lowCount, inventory.low[0].name], [1, 80, 1, 'Rice']);
});

test('one branch shows only that branch, and no branches shows nothing', async () => {
    const second = await load([cafe.branches[1].id]);
    assert.deepEqual([second.totals.sales, second.topItems.length, second.inventory.items], [113, 1, 0]);
    const none = await load([]);
    assert.deepEqual([none.totals.orders, none.topItems.length], [0, 0]);
    assert.equal((await load(undefined, addDays(day, -1), 2)).byDay.length, 2);
});

test('the number of guests and the address are kept only where they belong', async () => {
    const items = [{ menuItemId: cafe.dish.id, quantity: 1 }];
    const create = (data: object) => OrderService.createOrder({ branchId: cafe.branchId, items, ...data }, cafe.tenantId);
    // Only branches that call numbers hand out tokens, and then only to guests who sit down.
    await prisma.branch.update({ where: { id: cafe.branchId }, data: { hasTokenSystem: true } });
    const dineIn = await create({ guestCount: 3, deliveryAddress: 'x' });
    assert.deepEqual([dineIn.guestCount, dineIn.deliveryAddress, dineIn.tokenNumber !== null], [3, null, true]);
    const delivery = await create({ orderType: 'DELIVERY', guestCount: 3, deliveryAddress: 'Patan' });
    assert.deepEqual([delivery.orderType, delivery.guestCount, delivery.deliveryAddress, delivery.tokenNumber], ['DELIVERY', null, 'Patan', null]);
});

test('a discount on a dish lowers what every order pays for it', async () => {
    const cafe = await makeCafe();
    const { MenuService } = await import('../src/modules/menu/menu.service');
    await MenuService.updateMenuItem(cafe.dish.id, { discountPercentage: 15 }, cafe.tenantId);
    const order = await OrderService.createOrder({ branchId: cafe.branchId, items: [{ menuItemId: cafe.dish.id, quantity: 2 }], paymentMethod: 'CASH_PAYMENT' } as never);
    assert.deepEqual([Number(order.orderItems[0].price), Number(order.totalAmount)], [96.05, 192.1]);
    await assert.rejects(MenuService.updateMenuItem(cafe.dish.id, { discountPercentage: 100 }, cafe.tenantId), /Discount must be/);
    await MenuService.updateMenuItem(cafe.dish.id, { name: 'Momo' }, cafe.tenantId);
    assert.equal(Number((await prisma.menuItem.findUniqueOrThrow({ where: { id: cafe.dish.id } })).discountPercentage), 15);
});
