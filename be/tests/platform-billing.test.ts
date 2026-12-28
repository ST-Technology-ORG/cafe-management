import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { after, before, beforeEach, test } from 'node:test';
import { addDays, dayStart, today } from '../src/modules/accounting/accounting.common';
import { addMonths, changePlan, createPlan, nextPeriodStart, recordPayment, runBilling, setDueDate, updatePlan, voidPayment } from '../src/modules/platform/billing';
import { billingFor, noticesFor, requestPlan } from '../src/modules/platform/cafe.routes';
import { getInsights } from '../src/modules/platform/insights';
import { billingOf, PlatformAdmin, Settings } from '../src/modules/platform/platform.common';
import { getCafe, suspendCafe } from '../src/modules/platform/platform.service';
import { mailer } from '../src/utils/mailer';
import { cleanUp, makeCafe, prisma } from './helpers';

type Cafe = Awaited<ReturnType<typeof makeCafe>>;
const admin: PlatformAdmin = { id: `test-${randomUUID()}`, name: 'Tester', role: 'OWNER' };
const settings: Settings = { trialDays: 14, graceDays: 7, reminderDays: 7, autoSuspend: false, requireTwoFactor: false, supportContact: '9800000000' };
const plans: string[] = [];
const real = { ...mailer };
let sent: { to: string; subject: string }[] = [];
let cafe: Cafe;
let id: string;

const makePlan = async (monthlyPrice: number) => {
    const plan = await prisma.plan.create({ data: { name: `Plan ${monthlyPrice}`, slug: `test-${randomUUID()}`, monthlyPrice, menuItemsLimit: 10 } });
    plans.push(plan.id);
    return plan;
};
/** Puts the due date some days from today, without the checks people get. */
const dueIn = (days: number, isTrial = false) =>
    prisma.subscription.updateMany({ where: { tenantId: id, status: 'ACTIVE' }, data: { renewsAt: dayStart(addDays(today(), days)), isTrial, reminderKey: null } });
const pay = (extra: object = {}) => recordPayment(admin, id, { amount: 1500, months: 1, method: 'ESEWA', requestKey: randomUUID(), ...extra });
const due = async () => (await getCafe(id)).billing;
const check = (over: Partial<Settings> = {}) => runBilling(new Date(), { id }, { ...settings, ...over });

before(async () => {
    cafe = await makeCafe();
    id = cafe.tenantId;
    await prisma.user.create({ data: { tenantId: id, email: `bill-${id}@example.com`, name: 'Asha', role: 'ADMIN', password: 'x' } });
    await changePlan(admin, id, (await makePlan(1500)).id);
});
beforeEach(() => {
    sent = [];
    mailer.isConfigured = () => true;
    mailer.send = async (mail) => void sent.push(mail);
});
after(async () => {
    Object.assign(mailer, real);
    await prisma.platformActivity.deleteMany({ where: { OR: [{ userId: admin.id }, { tenantId: id }] } });
    await prisma.subscriptionPayment.deleteMany({ where: { tenantId: id } });
    await prisma.subscription.deleteMany({ where: { tenantId: id } });
    await prisma.plan.deleteMany({ where: { id: { in: plans } } });
    await cleanUp();
});

test('months end on a day that exists, and a late payment does not charge for closed days', () => {
    assert.equal(addMonths('2027-01-31', 1), '2027-02-28');
    assert.equal(addMonths('2027-12-15', 14), '2029-02-15');
    const at = (days: number) => nextPeriodStart(dayStart(addDays(today(), days)), 7);
    assert.deepEqual([at(5), at(0), at(-6), at(-7), nextPeriodStart(null, 7)], [addDays(today(), 5), today(), addDays(today(), -6), today(), today()]);
});

test('the state of a cafe follows its due date', () => {
    const state = (days: number, isTrial = false) => billingOf({ renewsAt: dayStart(addDays(today(), days)), isTrial }, settings).state;
    assert.deepEqual([state(8), state(7), state(1), state(0), state(-6), state(-7)], ['PAID', 'DUE_SOON', 'DUE_SOON', 'GRACE', 'GRACE', 'OVERDUE']);
    assert.equal(state(3, true), 'TRIAL');
    assert.equal(billingOf({ renewsAt: null, isTrial: false }, settings).state, 'FREE');
    assert.equal(billingOf(null, settings).state, 'NONE');
});

test('a payment moves the due date once, and voiding it puts the date back', async () => {
    await dueIn(3, true);
    const requestKey = randomUUID();
    await Promise.all([pay({ requestKey }), pay({ requestKey })]);
    const start = addDays(today(), 3);
    assert.deepEqual((await due()).dueAt, dayStart(addMonths(start, 1)));
    assert.equal((await due()).isTrial, false);
    await pay({ months: 12, amount: 15000 });
    assert.deepEqual((await due()).dueAt, dayStart(addMonths(addMonths(start, 1), 12)));

    const [latest, first] = (await getCafe(id)).payments;
    await assert.rejects(voidPayment(admin, id, first.id, 'Wrong cafe'), /latest/);
    await voidPayment(admin, id, latest.id, 'Wrong amount');
    await voidPayment(admin, id, first.id, 'Wrong cafe');
    assert.deepEqual([(await due()).dueAt, (await due()).isTrial], [dayStart(start), true]);
    for (const bad of [{ amount: 0 }, { amount: -5 }, { months: 0 }, { months: 1.5 }, { method: 'toString' }, { paidOn: addDays(today(), 1) }, { requestKey: '' }]) await assert.rejects(pay(bad));
    assert.equal((await getCafe(id)).payments.length, 2);
});

test('one reminder before and one after the due date, never twice', async () => {
    await dueIn(20);
    assert.equal((await check()).reminded, 0);
    await dueIn(5);
    await Promise.all([check(), check()]);
    await check();
    assert.deepEqual(sent.map((mail) => mail.to), [`bill-${id}@example.com`]);
    await prisma.subscription.updateMany({ where: { tenantId: id, status: 'ACTIVE' }, data: { renewsAt: dayStart(addDays(today(), -1)) } });
    await check();
    await check();
    assert.equal(sent.length, 2);
    assert.match(sent[1].subject, /is due/);
});

test('a reminder that could not be sent is tried again', async () => {
    await dueIn(2);
    mailer.send = async () => Promise.reject(new Error('no connection'));
    assert.equal((await check()).reminded, 0);
    mailer.send = async (mail) => void sent.push(mail);
    assert.equal((await check()).reminded, 1);
});

test('overdue cafes are suspended only if that is on, and paying opens them again', async () => {
    await dueIn(-7);
    assert.equal((await check()).suspended, 0);
    assert.equal((await getCafe(id)).suspendedAt, null);
    assert.equal((await check({ autoSuspend: true })).suspended, 1);
    assert.ok((await getCafe(id)).suspendedAt);
    assert.equal((await check({ autoSuspend: true })).suspended, 0);
    await pay();
    assert.equal((await getCafe(id)).suspendedAt, null);
    assert.deepEqual((await due()).dueAt, dayStart(addMonths(today(), 1)));

    await suspendCafe(admin, id, 'Breaks the rules');
    await pay();
    assert.ok((await getCafe(id)).suspendedAt, 'a payment does not undo a suspension for something else');
    await prisma.tenant.update({ where: { id }, data: { suspendedAt: null } });
});

test('changing the plan keeps what was paid for, and answers the request', async () => {
    const bigger = await makePlan(3000);
    const before = (await due()).dueAt;
    assert.equal((await requestPlan(id, bigger.id)).requestedPlanId, bigger.id);
    await changePlan(admin, id, bigger.id);
    const now = await getCafe(id);
    assert.deepEqual([now.billing.dueAt, now.requestedPlanId, now.plan?.name], [before, null, 'Plan 3000']);
    await assert.rejects(requestPlan(id, bigger.id), /already/);
});

test('plans are checked, and a retired one cannot be chosen', async () => {
    await assert.rejects(createPlan(admin, { name: '' }), /required/);
    await assert.rejects(createPlan(admin, { name: 'X', monthlyPrice: -1 }), /negative/);
    await assert.rejects(createPlan(admin, { name: 'X', seatsLimit: 0 }), /whole number/);
    const plan = await makePlan(10);
    await updatePlan(admin, plan.id, { name: 'Old', monthlyPrice: '', branchesLimit: 2, isActive: false });
    const saved = await prisma.plan.findUniqueOrThrow({ where: { id: plan.id } });
    assert.deepEqual([saved.monthlyPrice, saved.branchesLimit, saved.menuItemsLimit], [null, 2, null]);
    await assert.rejects(changePlan(admin, id, plan.id), /Choose a plan/);
    const starter = await prisma.plan.findUniqueOrThrow({ where: { slug: 'starter' } });
    await assert.rejects(updatePlan(admin, starter.id, { name: starter.name, isActive: false }), /cannot be retired/);
});

test('owners see their bill, staff do not, and voided payments stay between us', async () => {
    await setDueDate(admin, id, addDays(today(), 2));
    assert.equal((await noticesFor(id, true)).billing?.days, 2);
    assert.equal((await noticesFor(id, false)).billing, null);
    const view = await billingFor(id);
    assert.equal(view.payments.length, 2);
    assert.ok(!('recordedBy' in view.payments[0]));
    await assert.rejects(setDueDate(admin, id, today()), /after today/);
});

test('the overview adds up income and lists who needs attention', async () => {
    const insights = await getInsights();
    assert.equal(insights.months.length, 12);
    assert.equal(insights.months[11].month, today().slice(0, 7));
    assert.ok(insights.months[11].income >= 3000);
    assert.ok(insights.dueSoon.some((row) => row.id === id));
    await prisma.tenant.update({ where: { id }, data: { createdAt: new Date(Date.now() - 5 * 86_400_000) } });
    assert.equal((await getInsights()).atRisk.find((row) => row.id === id)?.reason, 'NO_ORDERS');
});
