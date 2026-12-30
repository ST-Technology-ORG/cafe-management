import prisma from '../../config/database';
import { addMonths } from './billing';
import { businessDay, DAY_MS, today } from '../accounting/accounting.common';
import { CAFES, daysAgo, getSettings } from './platform.common';
import { cafeSelect, RECENT_DAYS, showCafe } from './platform.service';

const MONTHS = 12;
const QUIET_DAYS = 7;
/** A new cafe gets this long to set itself up before it counts as stuck. */
const SETUP_DAYS = 3;
const NEAR_LIMIT = 0.8;
const SHOWN = 50;
const LIMITS = [['branches', 'branchesLimit'], ['seats', 'seatsLimit'], ['menuItems', 'menuItemsLimit']] as const;

export const getInsights = async () => {
    const months = Array.from({ length: MONTHS }, (_, index) => addMonths(`${today().slice(0, 7)}-01`, index - MONTHS + 1).slice(0, 7));
    const [settings, tenants, latest, sales, income] = await Promise.all([
        getSettings(),
        prisma.tenant.findMany({ where: CAFES, select: cafeSelect, orderBy: { createdAt: 'desc' } }),
        prisma.order.groupBy({ by: ['tenantId'], _max: { createdAt: true } }),
        prisma.order.groupBy({
            by: ['tenantId'],
            where: { tenant: CAFES, paidAt: { gte: daysAgo(RECENT_DAYS) }, status: { not: 'CANCELLED' } },
            _sum: { totalAmount: true },
            _count: { _all: true },
        }),
        prisma.$queryRaw<{ month: string; total: number }[]>`
            SELECT to_char("paidOn", 'YYYY-MM') AS month, SUM("amount")::float8 AS total
            FROM "SubscriptionPayment" WHERE "voidedAt" IS NULL AND "paidOn" >= ${`${months[0]}-01`}::date GROUP BY 1`,
    ]);
    const lastOrder = new Map(latest.map((row) => [row.tenantId, row._max.createdAt]));
    const cafes = tenants.map((row) => ({ ...showCafe(row, settings), lastOrderAt: lastOrder.get(row.id) ?? null }));
    const open = cafes.filter((cafe) => !cafe.suspendedAt);
    const brief = ({ id, name, owner }: (typeof cafes)[number]) => ({ id, name, owner: owner?.email ?? null });
    const nameOf = new Map(cafes.map((cafe) => [cafe.id, cafe.name]));

    const joined = new Map<string, number>();
    cafes.forEach((cafe) => {
        const month = businessDay(cafe.createdAt).slice(0, 7);
        joined.set(month, (joined.get(month) ?? 0) + 1);
    });
    const incomeBy = new Map(income.map((row) => [row.month, row.total]));

    const atRisk = open.flatMap((cafe) => {
        const age = Date.now() - cafe.createdAt.getTime();
        const quiet = cafe.lastOrderAt && Math.floor((Date.now() - cafe.lastOrderAt.getTime()) / DAY_MS);
        const reason = quiet !== null ? (quiet >= QUIET_DAYS ? 'QUIET' : null) : age < SETUP_DAYS * DAY_MS ? null : cafe.usage.menuItems === 0 ? 'NO_MENU' : 'NO_ORDERS';
        return reason ? [{ ...brief(cafe), reason, days: quiet ?? Math.floor(age / DAY_MS) }] : [];
    });
    const nearLimit = open.flatMap((cafe) => {
        const near = LIMITS.flatMap(([used, key]) => {
            const limit = cafe.plan?.[key];
            // One branch on a one-branch plan is normal, so a limit of 1 says nothing.
            return limit && limit > 1 && cafe.usage[used] >= limit * NEAR_LIMIT ? [{ what: used, used: cafe.usage[used], limit }] : [];
        });
        return near.length ? [{ ...brief(cafe), plan: cafe.plan!.name, near }] : [];
    });
    const billing = (states: string[]) =>
        open.filter((cafe) => states.includes(cafe.billing.state)).sort((a, b) => a.billing.days! - b.billing.days!).map((cafe) => ({ ...brief(cafe), ...cafe.billing }));
    const plans = new Map((await prisma.plan.findMany({ select: { id: true, name: true } })).map((plan) => [plan.id, plan.name]));
    const totalSales = sales.reduce((sum, row) => sum + Number(row._sum.totalAmount ?? 0), 0);

    return {
        months: months.map((month) => ({ month, cafes: joined.get(month) ?? 0, income: incomeBy.get(month) ?? 0 })),
        /** What paying cafes are worth in a month at today's monthly prices. */
        monthlyValue: open.filter((cafe) => ['PAID', 'DUE_SOON', 'GRACE'].includes(cafe.billing.state) && !cafe.billing.isTrial).reduce((sum, cafe) => sum + (cafe.plan?.monthlyPrice ?? 0), 0),
        paying: open.filter((cafe) => ['PAID', 'DUE_SOON'].includes(cafe.billing.state)).length,
        trials: open.filter((cafe) => cafe.billing.state === 'TRIAL').length,
        totalCafes: cafes.length,
        totalSales,
        totalOrders: sales.reduce((sum, row) => sum + row._count._all, 0),
        topCafes: sales
            .map((row) => ({ id: row.tenantId, name: nameOf.get(row.tenantId) ?? '', sales: Number(row._sum.totalAmount ?? 0), orders: row._count._all }))
            .sort((a, b) => b.sales - a.sales)
            .slice(0, 10),
        overdue: billing(['OVERDUE']).slice(0, SHOWN),
        dueSoon: [...billing(['GRACE', 'DUE_SOON']), ...billing(['TRIAL']).filter((row) => row.days! <= settings.reminderDays)].slice(0, SHOWN),
        planRequests: open.flatMap((cafe) => (cafe.requestedPlanId ? [{ ...brief(cafe), from: cafe.plan?.name ?? null, to: plans.get(cafe.requestedPlanId) ?? 'a removed plan', at: cafe.requestedPlanAt }] : [])).slice(0, SHOWN),
        atRisk: atRisk.slice(0, SHOWN),
        nearLimit: nearLimit.slice(0, SHOWN),
    };
};
