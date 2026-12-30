import prisma from '../../config/database';
import { orderName } from '../../utils/pdf';
import { daysAgo } from '../platform/platform.common';

export interface Alert {
    id: string;
    level: 'high' | 'medium';
    kind: 'CANCELLED' | 'DISCOUNT' | 'UNDONE' | 'CASH' | 'UNPAID';
    title: string;
    text: string;
    at: Date;
}
const BIG_DISCOUNT = 0.3;
const MANY = 5;
const UNPAID_HOURS = 12;
const paisa = (value: unknown) => Math.round(Number(value ?? 0) * 100);
const rupees = (value: number) => `Rs. ${(value / 100).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

/**
 * Things an owner who was not there would want to know. Each can have a good reason, so the words say what happened
 * and never that somebody stole.
 */
export const findAlerts = async ({ tenantId, branchId }: { tenantId: string; branchId?: string }, days = 7) => {
    const since = daysAgo(days);
    const where = { tenantId, ...(branchId && { branchId }) };
    const pick = { id: true, tokenNumber: true, totalAmount: true, table: { select: { label: true } } } as const;
    const [cancelled, discounted, undone, counts, unpaid, people] = await Promise.all([
        prisma.order.findMany({ where: { ...where, status: 'CANCELLED', cancellationRequestedAt: { gte: since } }, select: { ...pick, cancellationRequestedAt: true, cancellationRequestedBy: true, cancellationPreviousStatus: true }, orderBy: { cancellationRequestedAt: 'desc' } }),
        prisma.order.findMany({ where: { ...where, status: { not: 'CANCELLED' }, paidAt: { gte: since }, discountAmount: { gt: 0 } }, select: { ...pick, subtotalAmount: true, discountAmount: true, rewardAmount: true, offerAmount: true, paidAt: true, paidBy: true }, orderBy: { paidAt: 'desc' } }),
        prisma.activityLog.findMany({ where: { ...where, area: 'payments', summary: { startsWith: 'Undid the payment' }, createdAt: { gte: since } }, select: { id: true, userId: true, userName: true, summary: true, createdAt: true }, orderBy: { createdAt: 'desc' } }),
        prisma.cashCount.findMany({ where: { ...where, createdAt: { gte: since } }, select: { id: true, expected: true, counted: true, note: true, createdBy: true, createdAt: true, account: { select: { name: true } } }, orderBy: { createdAt: 'desc' } }),
        prisma.order.findMany({ where: { ...where, status: 'COMPLETED', paidAt: null, createdAt: { gte: since }, completedAt: { lt: new Date(Date.now() - UNPAID_HOURS * 3_600_000) } }, select: { ...pick, completedAt: true }, orderBy: { completedAt: 'desc' } }),
        prisma.user.findMany({ where: { tenantId }, select: { id: true, name: true } }),
    ]);
    const names = new Map(people.map((person) => [person.id, person.name]));
    const nameOf = (id: string | null) => (id && names.get(id)) || 'Someone';
    const placeOf = (order: { id: string; tokenNumber: number | null; table: { label: string } | null }) => `${orderName(order)}${order.table ? `, Table ${order.table.label}` : ''}`;

    type Person = { id: string; name: string; cancelled: number; cancelledValue: number; discounts: number; discountValue: number; undone: number; cashShort: number };
    const byPerson = new Map<string, Person>();
    const person = (id: string | null, name = nameOf(id)) => {
        const key = id ?? 'unknown';
        if (!byPerson.has(key)) byPerson.set(key, { id: key, name, cancelled: 0, cancelledValue: 0, discounts: 0, discountValue: 0, undone: 0, cashShort: 0 });
        return byPerson.get(key)!;
    };
    const alerts: Alert[] = [];

    for (const order of cancelled) {
        const row = person(order.cancellationRequestedBy);
        row.cancelled++;
        row.cancelledValue += paisa(order.totalAmount);
        if (order.cancellationPreviousStatus === 'READY')
            alerts.push({ id: `cancel-${order.id}`, level: 'high', kind: 'CANCELLED', title: 'Cancelled after the food was ready', text: `${row.name} cancelled ${placeOf(order)}, ${rupees(paisa(order.totalAmount))}`, at: order.cancellationRequestedAt! });
    }
    for (const order of discounted) {
        const off = paisa(order.discountAmount) - paisa(order.rewardAmount) - paisa(order.offerAmount);
        if (off <= 0) continue;
        const row = person(order.paidBy);
        row.discounts++;
        row.discountValue += off;
        const share = off / (paisa(order.subtotalAmount) || 1);
        if (share >= BIG_DISCOUNT && off >= 10_000)
            alerts.push({ id: `discount-${order.id}`, level: share >= 0.5 ? 'high' : 'medium', kind: 'DISCOUNT', title: `${Math.round(share * 100)}% discount`, text: `${row.name} took ${rupees(off)} off ${placeOf(order)}`, at: order.paidAt! });
    }
    for (const log of undone) {
        const row = person(log.userId, log.userName);
        row.undone++;
        alerts.push({ id: `undone-${log.id}`, level: 'medium', kind: 'UNDONE', title: 'A payment was undone', text: `${row.name}: ${log.summary}`, at: log.createdAt });
    }
    for (const count of counts) {
        const short = paisa(count.expected) - paisa(count.counted);
        if (short <= 0) continue;
        const row = person(count.createdBy);
        row.cashShort += short;
        if (short >= 10_000)
            alerts.push({ id: `cash-${count.id}`, level: short >= 100_000 ? 'high' : 'medium', kind: 'CASH', title: `${rupees(short)} missing from ${count.account.name}`, text: `${row.name} counted ${rupees(paisa(count.counted))}, but the books say ${rupees(paisa(count.expected))}${count.note ? `. Note: ${count.note}` : ''}`, at: count.createdAt });
    }
    if (unpaid.length) {
        const total = unpaid.reduce((sum, order) => sum + paisa(order.totalAmount), 0);
        alerts.push({ id: 'unpaid', level: total >= 100_000 ? 'high' : 'medium', kind: 'UNPAID', title: `${unpaid.length} served ${unpaid.length === 1 ? 'order is' : 'orders are'} not paid`, text: `${rupees(total)} in all, served more than ${UNPAID_HOURS} hours ago: ${unpaid.slice(0, 5).map(placeOf).join('; ')}${unpaid.length > 5 ? ' and more' : ''}`, at: unpaid[0]!.completedAt! });
    }
    // One person doing most of it, where there are others who could.
    if (people.length > 1)
        for (const row of byPerson.values()) {
            const latest = (list: { at: Date | null; by: string | null }[]) => list.find((entry) => (entry.by ?? 'unknown') === row.id)?.at ?? new Date();
            if (row.cancelled >= MANY && row.cancelled * 2 > cancelled.length)
                alerts.push({ id: `many-cancel-${row.id}`, level: 'high', kind: 'CANCELLED', title: `${row.name} made ${row.cancelled} of ${cancelled.length} cancellations`, text: `Worth ${rupees(row.cancelledValue)} in ${days} days`, at: latest(cancelled.map((order) => ({ at: order.cancellationRequestedAt, by: order.cancellationRequestedBy }))) });
            if (row.undone >= 3)
                alerts.push({ id: `many-undone-${row.id}`, level: 'high', kind: 'UNDONE', title: `${row.name} undid ${row.undone} payments`, text: `In ${days} days. Check that the money was really given back or paid again`, at: latest(undone.map((log) => ({ at: log.createdAt, by: log.userId }))) });
        }
    return {
        days,
        alerts: alerts.sort((a, b) => Number(b.level === 'high') - Number(a.level === 'high') || b.at.getTime() - a.at.getTime()).slice(0, 100),
        people: [...byPerson.values()].map((row) => ({ ...row, cancelledValue: row.cancelledValue / 100, discountValue: row.discountValue / 100, cashShort: row.cashShort / 100 })).sort((a, b) => b.cancelledValue + b.discountValue + b.cashShort - (a.cancelledValue + a.discountValue + a.cashShort)),
    };
};
