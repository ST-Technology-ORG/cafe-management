import prisma from '../../config/database';
import { toStockUnit } from '../../utils/units';
import { addDays, dayStart, today } from '../accounting/accounting.common';
import { BranchScope, recentCosts } from './profit';

const WEEKS = 6;
const RECENT = 14;
/** Bought on top of the forecast, because running out costs more than a little left over. */
const SPARE = 1.15;
const weekday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay();
const mean = (values: number[]) => (values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0);

/**
 * Plates to expect on `day`. `sold` holds the days with sales; every other day from `start` until yesterday counts as 0.
 * Saturdays look like Saturdays, and the last two weeks show where things are going. With less than two weeks of
 * sales there are no real weekdays yet, so the plain average is used.
 */
export const forecast = (sold: Map<string, number>, start: string, day: string, now = today()) => {
    const days: string[] = [];
    for (let past = addDays(now, -1); past >= start && days.length < WEEKS * 7; past = addDays(past, -1)) days.push(past);
    const plates = (list: string[]) => list.map((past) => sold.get(past) ?? 0);
    const recent = mean(plates(days.slice(0, RECENT)));
    const same = days.filter((past) => weekday(past) === weekday(day));
    return days.length < RECENT ? recent : 0.6 * mean(plates(same)) + 0.4 * recent;
};

/** Things that are weighed or poured can be bought in quarters; the rest only whole. */
export const roundUp = (amount: number, unit: string) => {
    const step = unit === 'kg' || unit === 'litre' ? 0.25 : 1;
    return Math.ceil(Number((amount / step).toFixed(6))) * step;
};

/** What to buy so that the coming days do not run out: what the recipes need, less what is there or already ordered. */
export const buyingList = async (scope: BranchScope, ahead = 1) => {
    const { tenantId, branchId } = scope;
    const now = today();
    const [sales, items, dishes, ordered, costs] = await Promise.all([
        prisma.$queryRaw<{ id: string; day: string; plates: bigint }[]>`
            SELECT i."menuItemId" AS id, to_char(o."createdAt" + INTERVAL '5 hours 45 minutes', 'YYYY-MM-DD') AS day, SUM(i."quantity") AS plates
            FROM "OrderItem" i JOIN "Order" o ON o."id" = i."orderId"
            WHERE o."tenantId" = ${tenantId} AND o."branchId" = ${branchId} AND o."status" <> 'CANCELLED'
              AND o."createdAt" >= ${dayStart(addDays(now, -WEEKS * 7))} AND o."createdAt" < ${dayStart(now)}
            GROUP BY 1, 2`,
        prisma.inventoryItem.findMany({
            where: { tenantId, branchId },
            select: { id: true, name: true, category: true, unit: true, quantity: true, reorderLevel: true, unitCost: true, unitConversions: true, supplier: { select: { id: true, name: true, phone: true } } },
            orderBy: { name: 'asc' },
        }),
        prisma.menuItem.findMany({
            where: { tenantId, isAvailable: true, OR: [{ branchId }, { sharedBranchIds: { has: branchId } }] },
            select: { id: true, name: true, recipe: { select: { ingredients: { select: { inventoryItemId: true, quantity: true, unit: true } } } } },
        }),
        prisma.purchase.groupBy({ by: ['inventoryItemId'], where: { tenantId, branchId, status: 'ORDERED' }, _sum: { quantity: true } }),
        recentCosts(scope),
    ]);
    const soldBy = new Map<string, Map<string, number>>();
    for (const { id, day, plates } of sales) soldBy.set(id, (soldBy.get(id) ?? new Map()).set(day, Number(plates)));
    const coming = Array.from({ length: ahead }, (_, index) => addDays(now, index + 1));
    const itemBy = new Map(items.map((item) => [item.id, item]));
    const need = new Map<string, number>();
    const forDishes = new Map<string, Set<string>>();

    const expected = dishes.flatMap((dish) => {
        const sold = soldBy.get(dish.id);
        if (!sold) return [];
        // A dish counts from its own first sale, so a new one is not held back by the time before it.
        const start = [...sold.keys()].sort()[0]!;
        const plates = coming.reduce((sum, day) => sum + forecast(sold, start, day, now), 0);
        for (const { inventoryItemId, quantity, unit } of dish.recipe?.ingredients ?? []) {
            const item = itemBy.get(inventoryItemId);
            const each = item && toStockUnit(quantity, unit, item);
            if (!each) continue;
            need.set(inventoryItemId, (need.get(inventoryItemId) ?? 0) + Number(each) * plates);
            forDishes.set(inventoryItemId, (forDishes.get(inventoryItemId) ?? new Set()).add(dish.name));
        }
        return [{ id: dish.id, name: dish.name, plates: Math.round(plates * 10) / 10, hasRecipe: Boolean(dish.recipe?.ingredients.length) }];
    }).sort((a, b) => b.plates - a.plates);

    const onTheWay = new Map(ordered.map((row) => [row.inventoryItemId, Number(row._sum.quantity ?? 0)]));
    const rows = items.flatMap((item) => {
        const needed = need.get(item.id) ?? 0;
        const stock = Number(item.quantity);
        const coming = onTheWay.get(item.id) ?? 0;
        const buy = roundUp(needed * SPARE + Number(item.reorderLevel) - stock - coming, item.unit);
        if (buy <= 0) return [];
        const each = costs.get(item.id)?.now ?? Number(item.unitCost);
        return [{
            id: item.id, name: item.name, category: item.category, unit: item.unit, stock, onTheWay: coming,
            needed: Math.round(needed * 1000) / 1000, buy, cost: each > 0 ? Math.round(buy * each) : null,
            supplier: item.supplier, dishes: [...(forDishes.get(item.id) ?? [])].slice(0, 5),
            /** Gone before the time is over if nothing is bought. */
            urgent: stock <= 0 || stock < needed,
        }];
    }).sort((a, b) => Number(b.urgent) - Number(a.urgent) || a.name.localeCompare(b.name));
    const firstDay = sales.map((row) => row.day).sort()[0];
    return {
        from: coming[0]!, to: coming[coming.length - 1]!, rows, expected: expected.slice(0, 50),
        totalCost: rows.reduce((sum, row) => sum + (row.cost ?? 0), 0),
        /** Days of sales behind this. Little history makes a rough guess. */
        historyDays: firstDay ? Math.round((Date.parse(now) - Date.parse(firstDay)) / 86_400_000) : 0,
        withoutRecipe: expected.filter((dish) => !dish.hasRecipe).map((dish) => dish.name),
    };
};
