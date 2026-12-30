import { Prisma } from '@prisma/client';
import prisma from '../../config/database';
import { composeMail, mailer } from '../../utils/mailer';
import { Feature, FEATURE_KEYS, FEATURES, forgetFeatures, includedIn } from '../../utils/features';
import { forgetSuspension } from '../../utils/suspension';
import { businessDay, dateToDay, dayStart, dayToDate, parseAmount, parseDay, parseText, today, toRupees } from '../accounting/accounting.common';
import { runMornings } from '../insights/ai';
import { AUTOMATIC, billingOf, CAFES, changeCafe, daysUntil, getSettings, inTransaction, logPlatform, PlatformAdmin, PlatformError, Settings } from './platform.common';

export const METHODS = { CASH: 'cash', BANK: 'bank transfer', ESEWA: 'eSewa', KHALTI: 'Khalti', FONEPAY: 'Fonepay', OTHER: 'other' } as const;
const rupees = (value: Prisma.Decimal.Value) => `Rs. ${Number(value).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "5 Jan 2027", as the date is in Nepal. */
export const dayText = (moment: Date) => {
    const [year, month, day] = businessDay(moment).split('-').map(Number);
    return `${day} ${MONTHS[month - 1]} ${year}`;
};

const wholeNumber = (raw: unknown, label: string, min: number, max: number) => {
    const value = typeof raw === 'number' || (typeof raw === 'string' && raw.trim()) ? Number(raw) : NaN;
    if (!Number.isInteger(value) || value < min || value > max) throw new PlatformError(400, `${label} must be a whole number from ${min} to ${max}`);
    return value;
};
const blank = (raw: unknown) => raw === null || raw === undefined || raw === '';

// ---- Plans ----
export const planSelect = {
    id: true, slug: true, name: true, branchesLimit: true, seatsLimit: true, menuItemsLimit: true, aiMonthlyLimit: true, monthlyPrice: true, yearlyPrice: true, isActive: true, withoutFeatures: true,
} satisfies Prisma.PlanSelect;
type PlanRow = Prisma.PlanGetPayload<{ select: typeof planSelect }>;
export const showPlan = ({ withoutFeatures, ...plan }: PlanRow) => ({
    ...plan,
    features: includedIn(withoutFeatures),
    monthlyPrice: plan.monthlyPrice === null ? null : Number(plan.monthlyPrice),
    yearlyPrice: plan.yearlyPrice === null ? null : Number(plan.yearlyPrice),
});

export const listPlans = async () => {
    const [plans, used] = await Promise.all([
        prisma.plan.findMany({ select: planSelect, orderBy: [{ isActive: 'desc' }, { createdAt: 'asc' }] }),
        prisma.subscription.groupBy({ by: ['planId'], where: { status: 'ACTIVE', tenant: CAFES }, _count: { _all: true } }),
    ]);
    const count = new Map(used.map((row) => [row.planId, row._count._all]));
    return plans.map((plan) => ({ ...showPlan(plan), cafes: count.get(plan.id) ?? 0 }));
};

const parsePlan = (body: Record<string, unknown>) => {
    const price = (key: string, label: string) => (blank(body[key]) ? null : toRupees(parseAmount(body[key], label, { zero: true })));
    const limit = (key: string, label: string) => (blank(body[key]) ? null : wholeNumber(body[key], label, 1, 100_000));
    if (body.features !== undefined && (!Array.isArray(body.features) || body.features.some((key) => !FEATURE_KEYS.includes(key as Feature)))) throw new PlatformError(400, 'Choose the features of this plan');
    if (body.isActive !== undefined && typeof body.isActive !== 'boolean') throw new PlatformError(400, 'Choose whether the plan is offered');
    return {
        name: parseText(body.name, 'Name', { required: true, max: 40 }),
        monthlyPrice: price('monthlyPrice', 'Monthly price'),
        yearlyPrice: price('yearlyPrice', 'Yearly price'),
        branchesLimit: limit('branchesLimit', 'Branches'),
        seatsLimit: limit('seatsLimit', 'Staff accounts'),
        menuItemsLimit: limit('menuItemsLimit', 'Menu items'),
        isActive: body.isActive !== false,
        ...(body.aiMonthlyLimit !== undefined && { aiMonthlyLimit: limit('aiMonthlyLimit', 'AI uses a month') }),
        // Left as they are when the form does not say anything about features.
        ...(Array.isArray(body.features) && { withoutFeatures: FEATURE_KEYS.filter((key) => !(body.features as unknown[]).includes(key)) }),
    };
};
const FIELDS = { name: 'name', monthlyPrice: 'monthly price', yearlyPrice: 'yearly price', branchesLimit: 'branches', seatsLimit: 'staff accounts', menuItemsLimit: 'menu items', aiMonthlyLimit: 'AI uses a month', isActive: 'offered' } as const;
const shown = (value: unknown) => (value === null ? 'none' : value === true ? 'yes' : value === false ? 'no' : String(value));

export const createPlan = async (admin: PlatformAdmin, body: Record<string, unknown>) => {
    const data = parsePlan(body);
    const slug = `${data.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'plan'}-${Date.now().toString(36)}`;
    await inTransaction(async (tx) => {
        await tx.plan.create({ data: { ...data, slug } });
        await logPlatform(tx, admin, 'plan', `Created the plan ${data.name}`);
    });
    return listPlans();
};

/** New limits and features count at once for every cafe on the plan. Prices only matter for payments recorded from now on. */
export const updatePlan = async (admin: PlatformAdmin, id: string, body: Record<string, unknown>) => {
    const data = parsePlan(body);
    await inTransaction(async (tx) => {
        const row = await tx.plan.findUnique({ where: { id }, select: planSelect });
        if (!row) throw new PlatformError(404, 'Plan not found');
        const before = showPlan(row);
        if (before.slug === 'starter' && !data.isActive) throw new PlatformError(409, 'New cafes start on this plan, so it cannot be retired');
        const changes = (Object.keys(FIELDS) as (keyof typeof FIELDS)[]).filter((key) => data[key] !== undefined && before[key] !== data[key]).map((key) => `${FIELDS[key]} ${shown(before[key])} to ${shown(data[key])}`);
        const after = data.withoutFeatures ? includedIn(data.withoutFeatures) : before.features;
        const names = (keys: Feature[]) => keys.map((key) => FEATURES[key]).join(' and ');
        const added = after.filter((key) => !before.features.includes(key));
        const removed = before.features.filter((key) => !after.includes(key));
        if (added.length) changes.push(`now with ${names(added)}`);
        if (removed.length) changes.push(`now without ${names(removed)}`);
        if (!changes.length) return;
        await tx.plan.update({ where: { id }, data });
        await logPlatform(tx, admin, 'plan', `Changed the plan ${before.name}: ${changes.join(', ')}`);
    });
    forgetFeatures();
    return listPlans();
};

/**
 * A smaller plan deletes nothing. The cafe cannot add more than its limits, and features it no longer has are closed
 * but keep their data, so everything is back after an upgrade. What was paid for stays paid.
 */
export const changePlan = async (admin: PlatformAdmin, id: string, planId: unknown) => {
    const plan = typeof planId === 'string' ? await prisma.plan.findUnique({ where: { id: planId }, select: { id: true, name: true, isActive: true } }) : null;
    if (!plan?.isActive) throw new PlatformError(400, 'Choose a plan');
    await changeCafe(admin, id, 'plan', async (tx, cafe) => {
        const current = cafe.subscriptions[0];
        if (current?.planId === plan.id) throw new PlatformError(409, `This cafe is already on ${plan.name}`);
        const now = new Date();
        await tx.subscription.updateMany({ where: { tenantId: id, status: 'ACTIVE' }, data: { status: 'CANCELLED', cancelledAt: now } });
        await tx.subscription.create({
            data: {
                tenantId: id, planId: plan.id, status: 'ACTIVE', startedAt: now,
                renewsAt: current?.renewsAt ?? null, isTrial: current?.isTrial ?? false, reminderKey: current?.reminderKey ?? null,
            },
        });
        await tx.tenant.update({ where: { id }, data: { planId: plan.id, requestedPlanId: null, requestedPlanAt: null } });
        return `Moved ${cafe.name} from ${current?.plan.name ?? 'no plan'} to ${plan.name}`;
    });
    forgetFeatures(id);
};

export const dismissPlanRequest = (admin: PlatformAdmin, id: string) =>
    changeCafe(admin, id, 'plan', async (tx, cafe) => {
        if (!cafe.requestedPlanId) throw new PlatformError(409, 'There is no plan request');
        await tx.tenant.update({ where: { id }, data: { requestedPlanId: null, requestedPlanAt: null } });
        return `Declined the plan request of ${cafe.name}`;
    });

// ---- Payments ----
/** The same day some months later, or the last day of that month if it is shorter. */
export const addMonths = (day: string, months: number) => {
    const [year, month, date] = day.split('-').map(Number);
    const last = new Date(Date.UTC(year, month + months, 0)).getUTCDate();
    return dateToDay(new Date(Date.UTC(year, month - 1 + months, Math.min(date, last))));
};

/** Paying on time or within the grace days continues from the due date; paying later starts from today. */
export const nextPeriodStart = (renewsAt: Date | null, graceDays: number, now = new Date()) =>
    renewsAt && daysUntil(renewsAt, now) > -Math.max(graceDays, 1) ? businessDay(renewsAt) : businessDay(now);

export const recordPayment = async (admin: PlatformAdmin, id: string, body: Record<string, unknown>) => {
    const amount = toRupees(parseAmount(body.amount, 'Amount'));
    const months = wholeNumber(body.months, 'Months', 1, 36);
    const method = String(body.method) as keyof typeof METHODS;
    if (!Object.keys(METHODS).includes(method)) throw new PlatformError(400, 'Choose how it was paid');
    const paidOn = blank(body.paidOn) ? today() : parseDay(body.paidOn, 'Payment date');
    if (paidOn > today()) throw new PlatformError(400, 'The payment date cannot be in the future');
    const requestKey = parseText(body.requestKey, 'Request key', { required: true, max: 64 });
    const reference = parseText(body.reference, 'Reference', { max: 100 }) || null;
    const note = parseText(body.note, 'Note', { max: 300 }) || null;
    const { graceDays } = await getSettings();
    try {
        await changeCafe(admin, id, 'payment', async (tx, cafe) => {
            const current = cafe.subscriptions[0];
            if (!current) throw new PlatformError(409, 'Choose a plan for this cafe first');
            const start = nextPeriodStart(current.renewsAt, graceDays);
            const periodEnd = dayStart(addMonths(start, months));
            await tx.subscriptionPayment.create({
                data: {
                    requestKey, tenantId: id, tenantName: cafe.name, planName: current.plan.name, amount, method, months, reference, note,
                    paidOn: dayToDate(paidOn), periodStart: dayStart(start), periodEnd,
                    previousRenewsAt: current.renewsAt, previousIsTrial: current.isTrial, recordedBy: admin.name,
                },
            });
            await tx.subscription.update({ where: { id: current.id }, data: { renewsAt: periodEnd, isTrial: false } });
            const lift = Boolean(cafe.suspendedAt && cafe.suspendKind === 'UNPAID');
            if (lift) await tx.tenant.update({ where: { id }, data: { suspendedAt: null, suspendReason: null, suspendKind: null } });
            return `Recorded ${rupees(amount)} from ${cafe.name} by ${METHODS[method]}, paid until ${dayText(periodEnd)}${lift ? ', and reactivated it' : ''}`;
        });
    } catch (error) {
        // The same form sent twice: the first one counted.
        if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) throw error;
    }
    forgetSuspension(id);
};

export const voidPayment = async (admin: PlatformAdmin, id: string, paymentId: string, reason: unknown) => {
    const why = parseText(reason, 'Reason', { required: true, max: 300 });
    await changeCafe(admin, id, 'payment', async (tx, cafe) => {
        const latest = await tx.subscriptionPayment.findFirst({ where: { tenantId: id, voidedAt: null }, orderBy: { createdAt: 'desc' } });
        if (!latest || latest.id !== paymentId) throw new PlatformError(409, 'Only the latest payment can be voided');
        await tx.subscriptionPayment.update({ where: { id: paymentId }, data: { voidedAt: new Date(), voidReason: why } });
        const current = cafe.subscriptions[0];
        // A due date that someone changed by hand since then is left alone.
        const back = current?.renewsAt?.getTime() === latest.periodEnd.getTime();
        if (back) await tx.subscription.update({ where: { id: current.id }, data: { renewsAt: latest.previousRenewsAt, isTrial: latest.previousIsTrial } });
        return `Voided the payment of ${rupees(latest.amount)} from ${cafe.name}: ${why}`;
    });
};

/** For longer trials, agreements and cafes from before billing. An empty day means never due. */
export const setDueDate = async (admin: PlatformAdmin, id: string, raw: unknown) => {
    const day = blank(raw) ? null : parseDay(raw, 'Due date');
    if (day && day <= today()) throw new PlatformError(400, 'Choose a day after today');
    await changeCafe(admin, id, 'billing', async (tx, cafe) => {
        const current = cafe.subscriptions[0];
        if (!current) throw new PlatformError(409, 'Choose a plan for this cafe first');
        const renewsAt = day ? dayStart(day) : null;
        await tx.subscription.update({ where: { id: current.id }, data: { renewsAt } });
        return `Changed the due date of ${cafe.name} from ${current.renewsAt ? dayText(current.renewsAt) : 'never'} to ${renewsAt ? dayText(renewsAt) : 'never'}`;
    });
};

const paymentSelect = {
    id: true, planName: true, amount: true, method: true, months: true, reference: true, note: true, paidOn: true, periodStart: true, periodEnd: true, recordedBy: true, voidedAt: true, voidReason: true,
} satisfies Prisma.SubscriptionPaymentSelect;
export const paymentsOf = async (tenantId: string) =>
    (await prisma.subscriptionPayment.findMany({ where: { tenantId }, select: paymentSelect, orderBy: { createdAt: 'desc' }, take: 60 })).map((row) => ({ ...row, amount: Number(row.amount) }));

// ---- The daily check: reminders, and suspension if that is switched on ----
const siteUrl = () => process.env.FRONTEND_URL || 'http://localhost:4000';

const emailOwners = async (tenantId: string, subject: string, paragraphs: string[], canSignIn = true) => {
    const owners = await prisma.user.findMany({ where: { tenantId, role: 'ADMIN', isActive: true }, select: { email: true } });
    const results = await Promise.allSettled(
        owners.map(({ email }) => mailer.send({ to: email, subject, ...composeMail(paragraphs, canSignIn ? { label: 'Open plan and billing', url: `${siteUrl()}/admin/settings/billing` } : undefined) }))
    );
    results.forEach((result) => result.status === 'rejected' && console.error('Could not send a billing email', result.reason));
    return owners.length === 0 || results.some((result) => result.status === 'fulfilled');
};

/**
 * Safe to run as often as wanted, and on several servers at once: each reminder is claimed in the database
 * before it is sent, and a suspension checks the cafe again with its row locked.
 */
export const runBilling = async (now = new Date(), only: Prisma.TenantWhereInput = {}, given?: Settings) => {
    const settings = given ?? (await getSettings());
    const contact = settings.supportContact ? `To pay or ask something, contact us: ${settings.supportContact}` : 'To pay or ask something, contact us.';
    const horizon = new Date(now.getTime() + (settings.reminderDays + 1) * 86_400_000);
    const due = await prisma.subscription.findMany({
        where: { status: 'ACTIVE', renewsAt: { lte: horizon }, tenant: { AND: [CAFES, { suspendedAt: null }, only] } },
        select: { id: true, tenantId: true, renewsAt: true, isTrial: true, reminderKey: true, tenant: { select: { name: true } } },
    });
    const done = { reminded: 0, suspended: 0 };
    for (const row of due) {
        try {
            const { state } = billingOf(row, settings, now);
            const days = daysUntil(row.renewsAt!, now);
            const { name } = row.tenant;
            if (state === 'OVERDUE' && settings.autoSuspend) {
                let suspended = false;
                await changeCafe(AUTOMATIC, row.tenantId, 'suspend', async (tx, cafe) => {
                    // Paid in the meantime?
                    if (cafe.suspendedAt || billingOf(cafe.subscriptions[0], settings, now).state !== 'OVERDUE') throw new PlatformError(409, 'No longer overdue');
                    await tx.tenant.update({ where: { id: row.tenantId }, data: { suspendedAt: now, suspendReason: `Not paid since ${dayText(row.renewsAt!)}`, suspendKind: 'UNPAID' } });
                    suspended = true;
                    return `Suspended ${cafe.name}: not paid since ${dayText(row.renewsAt!)}`;
                }).catch((error) => {
                    if (!(error instanceof PlatformError)) throw error;
                });
                if (suspended) {
                    forgetSuspension(row.tenantId);
                    done.suspended++;
                    if (mailer.isConfigured()) await emailOwners(row.tenantId, `${name} is suspended`, [`${name} was suspended because its plan was not paid.`, 'Nothing was deleted. It opens again as soon as the payment is recorded.', contact], false);
                }
                continue;
            }
            if (!mailer.isConfigured() || days > settings.reminderDays || state === 'OVERDUE') continue;

            const reminderKey = `${days > 0 ? 'before' : 'late'}:${businessDay(row.renewsAt!)}`;
            const claimed = await prisma.subscription.updateMany({
                where: { id: row.id, renewsAt: row.renewsAt, OR: [{ reminderKey: null }, { reminderKey: { not: reminderKey } }] },
                data: { reminderKey },
            });
            if (!claimed.count) continue;
            const what = row.isTrial ? 'free trial' : 'plan';
            const sent = await emailOwners(
                row.tenantId,
                days > 0 ? `Your ${what} ends on ${dayText(row.renewsAt!)}` : `Payment for ${name} is due`,
                [
                    days > 0 ? `The ${what} of ${name} ends on ${dayText(row.renewsAt!)}.` : `The ${what} of ${name} ended on ${dayText(row.renewsAt!)}.`,
                    ...(settings.graceDays > 0 ? [`Please pay before ${dayText(new Date(row.renewsAt!.getTime() + settings.graceDays * 86_400_000))} so that your cafe stays open.`] : []),
                    contact,
                ]
            );
            if (sent) done.reminded++;
            else await prisma.subscription.updateMany({ where: { id: row.id, reminderKey }, data: { reminderKey: row.reminderKey } });
        } catch (error) {
            console.error(`Billing check failed for cafe ${row.tenantId}`, error);
        }
    }
    return done;
};

/** Production only, unless BILLING_JOB=on: a developer's machine must not email or suspend real cafes. */
export const startBilling = () => {
    const on = process.env.BILLING_JOB ? process.env.BILLING_JOB === 'on' : process.env.NODE_ENV === 'production';
    if (!on) return;
    let busy = false;
    const run = async () => {
        if (busy) return;
        busy = true;
        await runBilling().catch((error) => console.error('Billing check failed', error));
        await runMornings().catch((error) => console.error('Morning summaries failed', error));
        busy = false;
    };
    setTimeout(run, 60_000).unref();
    setInterval(run, 60 * 60_000).unref();
};
