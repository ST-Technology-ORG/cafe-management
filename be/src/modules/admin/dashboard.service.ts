import { OrderStatus, OrderType, Prisma } from '@prisma/client';
import prisma from '../../config/database';
import { addDays, businessDay, businessHour, DAY_MS, dayStart, toPaisa, toRupees } from '../accounting/accounting.common';

export interface DashboardScope {
    tenantId: string;
    /** undefined = every branch of the cafe. */
    branchIds?: string[];
}

const LIVE: OrderStatus[] = ['PENDING', 'PREPARING', 'READY', 'CANCELLATION_PENDING'];
const TYPES: OrderType[] = ['DINE_IN', 'DELIVERY', 'TAKEAWAY'];
/** A table still not paid after this long was most likely forgotten, not still occupied. */
const TABLE_HOURS = 12;
const TOP = 5;

/** Adds up rows by key; amounts are in paisa until `rows` turns them into rupees. */
class Tally<K, Extra extends object = object> {
    private map = new Map<K, { orders: number; paisa: number } & Extra>();
    add(key: K, paisa: number, extra: Extra) {
        const row = this.map.get(key);
        if (row) {
            row.orders += 1;
            row.paisa += paisa;
            Object.assign(row, extra);
        } else this.map.set(key, { orders: 1, paisa, ...extra });
    }
    get(key: K) {
        const row = this.map.get(key);
        return { orders: row?.orders ?? 0, sales: toRupees(row?.paisa ?? 0) };
    }
    top(count: number) {
        return [...this.map.entries()]
            .sort(([, a], [, b]) => b.paisa - a.paisa || b.orders - a.orders)
            .slice(0, count)
            .map(([key, { paisa, ...rest }]) => ({ key, ...rest, sales: toRupees(paisa) }));
    }
}

const sumOf = <T>(rows: T[], pick: (row: T) => number) => rows.reduce((sum, row) => sum + pick(row), 0);

export class DashboardService {
    /** Everything on the owner's dashboard for a range of Nepal days, both ends included. */
    static async dashboard(scope: DashboardScope, from: string, to: string, days: number) {
        const where = { tenantId: scope.tenantId, ...(scope.branchIds && { branchId: { in: scope.branchIds } }) };
        const during = { gte: dayStart(from), lt: dayStart(addDays(to, 1)) };
        const before = { gte: dayStart(addDays(from, -days)), lt: during.gte };
        const orderBranch = !scope.branchIds
            ? Prisma.empty
            : scope.branchIds.length
              ? Prisma.sql`AND o."branchId" IN (${Prisma.join(scope.branchIds)})`
              : Prisma.sql`AND FALSE`;

        const [orders, earlier, items, live, tables, bookings, payments, purchases, expenses, stock] = await Promise.all([
            prisma.order.findMany({
                where: { ...where, createdAt: during },
                select: {
                    status: true, orderType: true, totalAmount: true, discountAmount: true, guestCount: true, createdAt: true,
                    paidAt: true, completedBy: true, customerName: true, customerPhone: true,
                },
                orderBy: { createdAt: 'asc' },
            }),
            this.earlierTotals(where, before),
            prisma.$queryRaw<{ menuItemId: string; name: string; quantity: bigint; revenue: Prisma.Decimal }[]>`
                SELECT i."menuItemId", m."name", SUM(i."quantity") AS quantity, SUM(i."quantity" * i."price") AS revenue
                FROM "OrderItem" i JOIN "Order" o ON o."id" = i."orderId" JOIN "MenuItem" m ON m."id" = i."menuItemId"
                WHERE o."tenantId" = ${scope.tenantId} ${orderBranch} AND o."status" = 'COMPLETED'
                  AND o."createdAt" >= ${during.gte} AND o."createdAt" < ${during.lt}
                GROUP BY i."menuItemId", m."name" ORDER BY revenue DESC`,
            prisma.order.groupBy({ by: ['status'], where: { ...where, status: { in: LIVE } }, _count: { _all: true } }),
            prisma.order.findMany({
                where: {
                    ...where,
                    orderType: 'DINE_IN',
                    paidAt: null,
                    status: { not: 'CANCELLED' },
                    createdAt: { gte: new Date(Date.now() - (TABLE_HOURS * DAY_MS) / 24) },
                },
                select: { guestCount: true },
            }),
            prisma.reservation.aggregate({
                where: { ...where, reservedAt: during, status: { notIn: ['CANCELLED', 'NO_SHOW'] } },
                _count: { _all: true },
                _sum: { partySize: true },
            }),
            prisma.order.findMany({
                where: { ...where, paidAt: during },
                select: { id: true, tokenNumber: true, customerName: true, totalAmount: true, paymentMethod: true, paidAt: true },
                orderBy: { paidAt: 'desc' },
            }),
            prisma.purchase.findMany({
                where: { ...where, status: 'RECEIVED', receivedAt: during },
                select: {
                    id: true, quantity: true, unitCost: true, vatAmount: true, receivedAt: true, paymentMethod: true,
                    inventoryItem: { select: { name: true, unit: true } }, supplier: { select: { name: true } },
                },
                orderBy: { receivedAt: 'desc' },
            }),
            prisma.expense.findMany({
                where: { ...where, spentAt: during },
                select: { id: true, title: true, category: true, amount: true, paymentMethod: true, spentAt: true },
                orderBy: { spentAt: 'desc' },
            }),
            prisma.inventoryItem.findMany({
                where,
                select: { id: true, name: true, category: true, unit: true, quantity: true, reorderLevel: true, unitCost: true },
                orderBy: { name: 'asc' },
            }),
        ]);

        const byDay = new Tally<string>();
        const byHour = new Tally<number>();
        const byType = new Tally<OrderType>();
        const byStaff = new Tally<string>();
        const byCustomer = new Tally<string, { name: string; phone: string }>();
        const byMethod = new Tally<string>();
        const hourGuests = Array<number>(24).fill(0);

        const completed = orders.filter((order) => order.status === 'COMPLETED');
        const cancelled = orders.filter((order) => order.status === 'CANCELLED');
        for (const order of completed) {
            const amount = toPaisa(order.totalAmount);
            byDay.add(businessDay(order.createdAt), amount, {});
            byHour.add(businessHour(order.createdAt), amount, {});
            byType.add(order.orderType, amount, {});
            if (order.completedBy) byStaff.add(order.completedBy, amount, {});
            // The same rule as the Customers page: a phone number is one person, otherwise the name.
            const phone = order.customerPhone?.trim() ?? '';
            const name = order.customerName?.trim() ?? '';
            if (phone || name) byCustomer.add(phone ? `p:${phone}` : `n:${name.toLowerCase()}`, amount, { ...(name && { name }), phone } as { name: string; phone: string });
        }
        for (const payment of payments) byMethod.add(payment.paymentMethod, toPaisa(payment.totalAmount), {});

        const seated = orders.filter((order) => order.orderType === 'DINE_IN' && order.status !== 'CANCELLED');
        for (const order of seated) hourGuests[businessHour(order.createdAt)] += order.guestCount ?? 0;

        const topStaff = byStaff.top(TOP);
        const people = await prisma.user.findMany({
            where: { tenantId: scope.tenantId, id: { in: topStaff.map((row) => row.key) } },
            select: { id: true, name: true },
        });
        const nameOf = new Map(people.map((person) => [person.id, person.name]));

        const purchaseCost = (row: (typeof purchases)[number]) => toPaisa(row.quantity.mul(row.unitCost).add(row.vatAmount));
        const outByDay = new Tally<string>();
        purchases.forEach((row) => outByDay.add(businessDay(row.receivedAt!), purchaseCost(row), {}));
        expenses.forEach((row) => outByDay.add(businessDay(row.spentAt), toPaisa(row.amount), {}));
        const byCategory = new Tally<string>();
        expenses.forEach((row) => byCategory.add(row.category, toPaisa(row.amount), {}));

        const itemRevenue = sumOf(items, (row) => toPaisa(row.revenue));
        const sales = sumOf(completed, (row) => toPaisa(row.totalAmount));
        const purchaseTotal = sumOf(purchases, purchaseCost);
        const expenseTotal = sumOf(expenses, (row) => toPaisa(row.amount));
        const liveCount = new Map(live.map((row) => [row.status, row._count._all]));

        const stockValue = (row: (typeof stock)[number]) => Math.max(0, toPaisa(row.quantity.mul(row.unitCost)));
        const low = stock.filter((row) => row.quantity.lte(row.reorderLevel));
        const byGroup = new Tally<string>();
        stock.forEach((row) => byGroup.add(row.category?.trim() || 'Other', stockValue(row), {}));

        const transactions = [
            ...payments.slice(0, 10).map((row) => ({
                id: `payment-${row.id}`, at: row.paidAt!, type: 'Payment', party: row.customerName ?? '',
                detail: `Order #${row.tokenNumber ?? row.id.slice(-6).toUpperCase()}`, method: row.paymentMethod as string | null, amount: toRupees(toPaisa(row.totalAmount)),
            })),
            ...purchases.slice(0, 10).map((row) => ({
                id: `purchase-${row.id}`, at: row.receivedAt!, type: 'Purchase', party: row.supplier?.name ?? '',
                detail: `${row.inventoryItem.name}, ${Number(row.quantity)} ${row.inventoryItem.unit}`, method: row.paymentMethod as string | null, amount: -toRupees(purchaseCost(row)),
            })),
            ...expenses.slice(0, 10).map((row) => ({
                id: `expense-${row.id}`, at: row.spentAt, type: 'Expense', party: '', detail: row.title, method: row.paymentMethod as string | null, amount: -toRupees(toPaisa(row.amount)),
            })),
        ].sort((a, b) => b.at.getTime() - a.at.getTime()).slice(0, 10);

        return {
            from,
            to,
            totals: {
                sales: toRupees(sales),
                orders: orders.length,
                completed: completed.length,
                cancelled: cancelled.length,
                averageOrder: completed.length ? toRupees(sales / completed.length) : 0,
                cancelledValue: toRupees(sumOf(cancelled, (row) => toPaisa(row.totalAmount))),
                discounts: toRupees(sumOf(completed, (row) => toPaisa(row.discountAmount))),
                /** Served in this period and still not paid. */
                unpaid: toRupees(sumOf(completed.filter((row) => !row.paidAt), (row) => toPaisa(row.totalAmount))),
                itemRevenue: toRupees(itemRevenue),
            },
            previous: earlier,
            byDay: Array.from({ length: days }, (_, index) => addDays(from, index)).map((date) => ({ date, ...byDay.get(date), spent: outByDay.get(date).sales })),
            byHour: hourGuests.map((guests, hour) => ({ hour, ...byHour.get(hour), guests })),
            byType: TYPES.map((type) => ({ type, ...byType.get(type) })),
            topItems: items.slice(0, TOP).map((row) => ({ menuItemId: row.menuItemId, name: row.name, quantity: Number(row.quantity), revenue: toRupees(toPaisa(row.revenue)) })),
            topStaff: topStaff.map(({ key, orders: count, sales: amount }) => ({ id: key, name: nameOf.get(key) ?? 'Former staff', orders: count, sales: amount })),
            topCustomers: byCustomer.top(TOP).map(({ key, ...row }) => ({ id: key, ...row, name: row.name ?? '' })),
            guests: {
                total: sumOf(seated, (row) => row.guestCount ?? 0),
                /** How many dine-in orders say how many people they were for, out of all of them. */
                counted: seated.filter((row) => row.guestCount !== null).length,
                dineInOrders: seated.length,
                now: { orders: tables.length, guests: sumOf(tables, (row) => row.guestCount ?? 0) },
                bookings: bookings._count._all,
                bookedGuests: bookings._sum.partySize ?? 0,
            },
            live: Object.fromEntries(LIVE.map((status) => [status, liveCount.get(status) ?? 0])),
            finance: {
                received: toRupees(sumOf(payments, (row) => toPaisa(row.totalAmount))),
                byMethod: byMethod.top(10).map(({ key, orders: count, sales: amount }) => ({ method: key, orders: count, amount })),
                purchases: toRupees(purchaseTotal),
                expenses: toRupees(expenseTotal),
                byCategory: byCategory.top(6).map(({ key, sales: amount }) => ({ category: key, amount })),
                left: toRupees(sales - purchaseTotal - expenseTotal),
                transactions,
            },
            inventory: {
                items: stock.length,
                value: toRupees(sumOf(stock, stockValue)),
                out: stock.filter((row) => row.quantity.lte(0)).length,
                lowCount: low.length,
                low: low
                    .sort((a, b) => Number(a.quantity) / (Number(a.reorderLevel) || 1) - Number(b.quantity) / (Number(b.reorderLevel) || 1))
                    .slice(0, 8)
                    .map((row) => ({ id: row.id, name: row.name, unit: row.unit, quantity: Number(row.quantity), reorderLevel: Number(row.reorderLevel) })),
                byCategory: byGroup.top(6).map(({ key, orders: count, sales: amount }) => ({ category: key, items: count, value: amount })),
                purchases: purchases.slice(0, 6).map((row) => ({
                    id: row.id, name: row.inventoryItem.name, unit: row.inventoryItem.unit, quantity: Number(row.quantity), supplier: row.supplier?.name ?? '', at: row.receivedAt!, amount: toRupees(purchaseCost(row)),
                })),
            },
        };
    }

    /** The same length of time just before, for the "+12%" notes. */
    private static async earlierTotals(where: Prisma.OrderWhereInput, before: { gte: Date; lt: Date }) {
        const [all, done, guests] = await Promise.all([
            prisma.order.count({ where: { ...where, createdAt: before } }),
            prisma.order.aggregate({ where: { ...where, createdAt: before, status: 'COMPLETED' }, _sum: { totalAmount: true }, _count: { _all: true } }),
            prisma.order.aggregate({ where: { ...where, createdAt: before, orderType: 'DINE_IN', status: { not: 'CANCELLED' } }, _sum: { guestCount: true } }),
        ]);
        const sales = toPaisa(done._sum.totalAmount ?? 0);
        return { sales: toRupees(sales), orders: all, averageOrder: done._count._all ? toRupees(sales / done._count._all) : 0, guests: guests._sum.guestCount ?? 0 };
    }
}
