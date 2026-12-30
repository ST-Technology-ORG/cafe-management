import { Prisma } from '@prisma/client';
import prisma from '../../config/database';
import { toStockUnit } from '../../utils/units';
import { daysAgo } from '../platform/platform.common';
import { businessDay, today, VAT_PERCENT } from '../accounting/accounting.common';
import { salePrice } from '../menu/menu.service';

export interface BranchScope {
    tenantId: string;
    branchId: string;
}
const DAYS = 30;
const round = (value: number) => Math.round(value * 100) / 100;

/** What each stock item cost per stock unit the last two times it was received. */
export const recentCosts = async ({ tenantId, branchId }: BranchScope) => {
    const rows = await prisma.$queryRaw<{ id: string; cost: Prisma.Decimal; nth: bigint }[]>`
        SELECT id, cost, nth FROM (
            SELECT "inventoryItemId" AS id, "unitCost" AS cost, ROW_NUMBER() OVER (PARTITION BY "inventoryItemId" ORDER BY "receivedAt" DESC NULLS LAST, "createdAt" DESC) AS nth
            FROM "Purchase" WHERE "tenantId" = ${tenantId} AND "branchId" = ${branchId} AND "status" = 'RECEIVED' AND "unitCost" > 0
        ) recent WHERE nth <= 2`;
    const costs = new Map<string, { now?: number; before?: number }>();
    for (const row of rows) costs.set(row.id, { ...costs.get(row.id), [Number(row.nth) === 1 ? 'now' : 'before']: Number(row.cost) });
    return costs;
};

/** The price that leaves this share of it as profit, rounded up to 5 rupees as menus are. `vat` is 1.13 when prices include VAT. */
export const priceFor = (cost: number, targetPercent: number, vat = 1) => Math.ceil(Number(((cost * vat) / (1 - targetPercent / 100) / 5).toFixed(6))) * 5;

/**
 * What every dish with a recipe earns. The ingredients are counted at what they cost the last time they were bought,
 * because that is what the next plate costs. Rent, salaries and gas are not in it.
 */
export const dishProfit = async (scope: BranchScope, targetPercent = 65) => {
    const { tenantId, branchId } = scope;
    const [dishes, sold, costs, books] = await Promise.all([
        prisma.menuItem.findMany({
            where: { tenantId, OR: [{ branchId }, { sharedBranchIds: { has: branchId } }] },
            select: {
                id: true, name: true, category: true, price: true, discountPercentage: true, isAvailable: true,
                recipe: { select: { ingredients: { select: { quantity: true, unit: true, inventoryItem: { select: { id: true, name: true, unit: true, unitConversions: true, unitCost: true } } } } } },
            },
            orderBy: { name: 'asc' },
        }),
        // A discount on the bill is shared by its dishes.
        prisma.$queryRaw<{ id: string; quantity: bigint; revenue: Prisma.Decimal }[]>`
            SELECT i."menuItemId" AS id, SUM(i."quantity") AS quantity,
                   SUM(i."quantity" * i."price" * CASE WHEN o."subtotalAmount" > 0 THEN o."totalAmount" / o."subtotalAmount" ELSE 0 END) AS revenue
            FROM "OrderItem" i JOIN "Order" o ON o."id" = i."orderId"
            WHERE o."tenantId" = ${tenantId} AND o."branchId" = ${branchId} AND o."status" = 'COMPLETED' AND o."createdAt" >= ${daysAgo(DAYS)}
            GROUP BY i."menuItemId"`,
        recentCosts(scope),
        prisma.accountingSettings.findUnique({ where: { tenantId }, select: { vatFrom: true } }),
    ]);
    const vat = books?.vatFrom && books.vatFrom.toISOString().slice(0, 10) <= today() ? 1 + VAT_PERCENT / 100 : 1;
    const soldBy = new Map(sold.map((row) => [row.id, { quantity: Number(row.quantity), revenue: Number(row.revenue) }]));

    const rows = dishes.flatMap((dish) => {
        const ingredients = dish.recipe?.ingredients ?? [];
        if (!ingredients.length) return [];
        let cost = 0;
        let costBefore = 0;
        const unknown: string[] = [];
        const risen: { name: string; percent: number }[] = [];
        for (const { quantity, unit, inventoryItem: item } of ingredients) {
            const amount = toStockUnit(quantity, unit, item);
            const recent = costs.get(item.id);
            const each = recent?.now ?? Number(item.unitCost);
            if (!amount || !(each > 0)) {
                unknown.push(item.name);
                continue;
            }
            cost += Number(amount) * each;
            costBefore += Number(amount) * (recent?.before ?? each);
            const percent = recent?.before ? Math.round((each / recent.before - 1) * 100) : 0;
            if (percent >= 5) risen.push({ name: item.name, percent });
        }
        const price = salePrice(dish);
        const net = price / vat;
        const margin = net > 0 && !unknown.length ? Math.round(((net - cost) / net) * 100) : null;
        const sales = soldBy.get(dish.id) ?? { quantity: 0, revenue: 0 };
        return [{
            id: dish.id, name: dish.name, category: dish.category, isAvailable: dish.isAvailable, price,
            cost: round(cost), costBefore: round(costBefore),
            /** Ingredients without a cost, so the profit cannot be known. */
            unknown, risen,
            margin,
            profitEach: unknown.length ? null : round(net - cost),
            sold: sales.quantity,
            profit: unknown.length ? null : round(sales.revenue / vat - cost * sales.quantity),
            suggestedPrice: margin !== null && margin < targetPercent ? priceFor(cost, targetPercent, vat) : null,
        }];
    });
    const known = rows.filter((row) => row.profit !== null);
    return {
        days: DAYS, targetPercent, hasVat: vat > 1,
        rows: rows.sort((a, b) => (b.profit ?? -Infinity) - (a.profit ?? -Infinity) || a.name.localeCompare(b.name)),
        totalProfit: round(known.reduce((sum, row) => sum + row.profit!, 0)),
        withoutRecipe: dishes.filter((dish) => !dish.recipe?.ingredients.length).map((dish) => ({ id: dish.id, name: dish.name, sold: soldBy.get(dish.id)?.quantity ?? 0 })).sort((a, b) => b.sold - a.sold),
        asOf: businessDay(new Date()),
    };
};
