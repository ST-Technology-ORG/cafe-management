import { Prisma } from '@prisma/client';
import prisma from '../../config/database';
import { forgetSuspension } from '../../utils/suspension';
import { nextPeriodStart, paymentsOf, planSelect, showPlan } from './billing';
import { billingOf, CAFES, changeCafe, daysAgo, getSettings, PlatformAdmin, PlatformError, Settings } from './platform.common';

const CAFES_PER_PAGE = 25;
const ACTIVITY_PER_PAGE = 50;
export const RECENT_DAYS = 30;
const pageOf = (value: unknown) => Math.min(Math.max(Math.trunc(Number(value)) || 1, 1), 10_000);
const textOf = (value: unknown) => (typeof value === 'string' ? value.trim().slice(0, 100) : '');

/** What is counted here is what utils/entitlements.ts holds against the plan. */
export const cafeSelect = {
    id: true,
    name: true,
    createdAt: true,
    suspendedAt: true,
    suspendReason: true,
    requestedPlanId: true,
    requestedPlanAt: true,
    subscriptions: { where: { status: 'ACTIVE' }, orderBy: { createdAt: 'desc' }, take: 1, select: { renewsAt: true, isTrial: true, plan: { select: planSelect } } },
    users: { where: { role: 'ADMIN', isActive: true }, orderBy: { createdAt: 'asc' }, take: 1, select: { name: true, email: true } },
    _count: {
        select: {
            branches: { where: { isActive: true } },
            users: { where: { isActive: true, role: { in: ['ADMIN', 'MANAGER', 'EMPLOYEE'] } } },
            menuItems: true,
        },
    },
} satisfies Prisma.TenantSelect;
type CafeRow = Prisma.TenantGetPayload<{ select: typeof cafeSelect }>;

export const showCafe = ({ subscriptions, users, _count, ...cafe }: CafeRow, settings: Settings) => ({
    ...cafe,
    plan: subscriptions[0] ? showPlan(subscriptions[0].plan) : null,
    billing: billingOf(subscriptions[0], settings),
    owner: users[0] ?? null,
    usage: { branches: _count.branches, seats: _count.users, menuItems: _count.menuItems },
});

const withSales = async (rows: CafeRow[]) => {
    const tenantId = { in: rows.map((row) => row.id) };
    const [settings, paid, latest] = await Promise.all([
        getSettings(),
        prisma.order.groupBy({
            by: ['tenantId'],
            where: { tenantId, paidAt: { gte: daysAgo(RECENT_DAYS) }, status: { not: 'CANCELLED' } },
            _sum: { totalAmount: true },
            _count: { _all: true },
        }),
        prisma.order.groupBy({ by: ['tenantId'], where: { tenantId }, _max: { createdAt: true } }),
    ]);
    const paidBy = new Map(paid.map((row) => [row.tenantId, row]));
    const latestBy = new Map(latest.map((row) => [row.tenantId, row._max.createdAt]));
    return rows.map((row) => ({
        ...showCafe(row, settings),
        recentSales: Number(paidBy.get(row.id)?._sum.totalAmount ?? 0),
        recentOrders: paidBy.get(row.id)?._count._all ?? 0,
        lastOrderAt: latestBy.get(row.id) ?? null,
    }));
};

export const listCafes = async (query: Record<string, unknown>) => {
    const search = textOf(query.search);
    const page = pageOf(query.page);
    const contains = { contains: search, mode: 'insensitive' as const };
    const where: Prisma.TenantWhereInput = {
        ...CAFES,
        ...(query.status === 'active' && { suspendedAt: null }),
        ...(query.status === 'suspended' && { suspendedAt: { not: null } }),
        ...(search && { OR: [{ name: contains }, { users: { some: { OR: [{ email: contains }, { name: contains }] } } }] }),
    };
    const [rows, matching, total, suspended, recent] = await Promise.all([
        prisma.tenant.findMany({ where, select: cafeSelect, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * CAFES_PER_PAGE, take: CAFES_PER_PAGE }),
        prisma.tenant.count({ where }),
        prisma.tenant.count({ where: CAFES }),
        prisma.tenant.count({ where: { ...CAFES, suspendedAt: { not: null } } }),
        prisma.tenant.count({ where: { ...CAFES, createdAt: { gte: daysAgo(RECENT_DAYS) } } }),
    ]);
    return {
        rows: await withSales(rows),
        page,
        pages: Math.max(Math.ceil(matching / CAFES_PER_PAGE), 1),
        stats: { total, active: total - suspended, suspended, recent },
    };
};

export const getCafe = async (id: string) => {
    const row = await prisma.tenant.findFirst({ where: { ...CAFES, id }, select: cafeSelect });
    if (!row) throw new PlatformError(404, 'Cafe not found');
    const [[cafe], branches, people, subscriptions, payments, settings] = await Promise.all([
        withSales([row]),
        prisma.branch.findMany({ where: { tenantId: id, isActive: true }, select: { id: true, name: true, location: true }, orderBy: { createdAt: 'asc' } }),
        prisma.user.findMany({ where: { tenantId: id, isActive: true }, select: { id: true, name: true, email: true, role: true }, orderBy: [{ role: 'asc' }, { createdAt: 'asc' }] }),
        prisma.subscription.findMany({ where: { tenantId: id }, select: { id: true, status: true, startedAt: true, cancelledAt: true, plan: { select: { name: true } } }, orderBy: { createdAt: 'desc' }, take: 20 }),
        paymentsOf(id),
        getSettings(),
    ]);
    return { ...cafe, branches, people, subscriptions, payments, nextPeriodStart: nextPeriodStart(cafe.billing.dueAt, settings.graceDays) };
};

export const suspendCafe = async (admin: PlatformAdmin, id: string, reason: unknown, unpaid = false) => {
    const why = typeof reason === 'string' ? reason.trim() : '';
    if (why.length < 3 || why.length > 300) throw new PlatformError(400, 'Write a reason of 3 to 300 characters');
    await changeCafe(admin, id, 'suspend', async (tx, cafe) => {
        if (cafe.suspendedAt) throw new PlatformError(409, 'This cafe is already suspended');
        await tx.tenant.update({ where: { id }, data: { suspendedAt: new Date(), suspendReason: why, suspendKind: unpaid ? 'UNPAID' : 'MANUAL' } });
        return `Suspended ${cafe.name}: ${why}`;
    });
    forgetSuspension(id);
};

export const reactivateCafe = async (admin: PlatformAdmin, id: string) => {
    await changeCafe(admin, id, 'reactivate', async (tx, cafe) => {
        if (!cafe.suspendedAt) throw new PlatformError(409, 'This cafe is not suspended');
        await tx.tenant.update({ where: { id }, data: { suspendedAt: null, suspendReason: null, suspendKind: null } });
        return `Reactivated ${cafe.name}`;
    });
    forgetSuspension(id);
};

/** `money` = false leaves out what cafes paid. */
export const listPlatformActivity = async (query: Record<string, unknown>, money = true) => {
    const page = pageOf(query.page);
    const tenantId = textOf(query.cafeId);
    // One more than a page tells whether there are older ones.
    const rows = await prisma.platformActivity.findMany({
        where: { ...(tenantId && { tenantId }), ...(!money && { action: { not: 'payment' } }) },
        select: { id: true, action: true, summary: true, userName: true, tenantId: true, tenantName: true, createdAt: true },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * ACTIVITY_PER_PAGE,
        take: ACTIVITY_PER_PAGE + 1,
    });
    return { rows: rows.slice(0, ACTIVITY_PER_PAGE), more: rows.length > ACTIVITY_PER_PAGE };
};
