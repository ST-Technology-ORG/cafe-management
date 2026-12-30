'use client';

import { useState } from 'react';
import { addMonths, parseISO } from 'date-fns';
import { CafeDetail, Plan, platformService, RecordedPayment } from '@/lib/api/platform-service';
import { useAuthStore } from '@/lib/store/auth-store';
import { formatRs } from '@/lib/utils/currency';
import { FEATURES, namesOf } from '@/lib/utils/features';
import { formatDate } from '@/lib/utils/format';
import { Choice, dayFromNow, Field, FormDialog, LIMITS, limitText, METHODS, MissingFeatures } from './ui';

interface DialogProps {
    cafe: CafeDetail;
    onClose: () => void;
    /** Runs the change, says it worked, and shows the cafe as it is now. */
    save: (change: () => Promise<unknown>, done: string) => Promise<void>;
}

const priceFor = (plan: Plan | null, months: number) => {
    if (!plan) return null;
    if (months % 12 === 0 && plan.yearlyPrice !== null) return (plan.yearlyPrice * months) / 12;
    return plan.monthlyPrice === null ? null : plan.monthlyPrice * months;
};
const newKey = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');

export function PaymentDialog({ cafe, onClose, save }: DialogProps) {
    const [requestKey] = useState(newKey);
    const [months, setMonths] = useState(1);
    // null = follow the plan's price.
    const [typed, setTyped] = useState<string | null>(null);
    const [form, setForm] = useState({ method: 'CASH', paidOn: dayFromNow(0), reference: '', note: '' });
    const amount = typed ?? String(priceFor(cafe.plan, months) ?? '');
    const until = addMonths(parseISO(cafe.nextPeriodStart), months);

    return (
        <FormDialog title="Record a payment" action="Record payment" onClose={onClose} onSave={() => save(() => platformService.recordPayment(cafe.id, { ...form, amount, months, requestKey }), 'Payment recorded')}>
            <p>{cafe.name}, {cafe.plan?.name}</p>
            <Choice label="Pays for" value={String(months)} onChange={(value) => setMonths(Number(value))} options={[1, 2, 3, 6, 12, 24].map((count) => ({ value: String(count), label: count % 12 === 0 ? `${count / 12} ${count === 12 ? 'year' : 'years'}` : `${count} ${count === 1 ? 'month' : 'months'}` }))} />
            <p className="rounded-lg bg-[#f5f7f9] p-3">From {formatDate(parseISO(cafe.nextPeriodStart), 'd MMM yyyy')}. The next payment is due on <b>{formatDate(until, 'd MMM yyyy')}</b>.</p>
            <Field label="Amount received (Rs.)" type="number" min="0.01" step="0.01" required value={amount} onChange={(event) => setTyped(event.target.value)} />
            <Choice label="Paid by" value={form.method} onChange={(method) => setForm({ ...form, method })} options={Object.entries(METHODS).map(([value, label]) => ({ value, label }))} />
            <Field label="Received on" type="date" required max={dayFromNow(0)} value={form.paidOn} onChange={(event) => setForm({ ...form, paidOn: event.target.value })} />
            <Field label="Transaction number (optional)" maxLength={100} value={form.reference} onChange={(event) => setForm({ ...form, reference: event.target.value })} />
            <Field label="Note (optional)" maxLength={300} hint="Only platform admins see it." value={form.note} onChange={(event) => setForm({ ...form, note: event.target.value })} />
        </FormDialog>
    );
}

export function VoidDialog({ cafe, payment, onClose, save }: DialogProps & { payment: RecordedPayment }) {
    const [reason, setReason] = useState('');
    return (
        <FormDialog title="Void this payment?" action="Void payment" danger cancel="Keep it" onClose={onClose} onSave={() => save(() => platformService.voidPayment(cafe.id, payment.id, reason), 'Payment voided')}>
            <p>{formatRs(payment.amount)} no longer counts as income, and the due date goes back to what it was. The payment stays in the list, marked as voided.</p>
            <Field label="Reason" required maxLength={300} value={reason} onChange={(event) => setReason(event.target.value)} />
        </FormDialog>
    );
}

export function DueDateDialog({ cafe, onClose, save }: DialogProps) {
    const [day, setDay] = useState(cafe.billing.days !== null && cafe.billing.days > 0 ? formatDate(cafe.billing.dueAt!, 'yyyy-MM-dd') : '');
    return (
        <FormDialog title="Change the due date" action="Save" onClose={onClose} onSave={() => save(() => platformService.setDueDate(cafe.id, day), 'Due date changed')}>
            <p>For a longer trial or a special agreement. If they paid, record a payment instead.</p>
            <Field label="Next payment due on" type="date" min={dayFromNow(1)} value={day} onChange={(event) => setDay(event.target.value)} hint="Leave it empty if this cafe never has to pay." />
        </FormDialog>
    );
}

export function PlanDialog({ cafe, plans, onClose, save }: DialogProps & { plans: Plan[] }) {
    const [planId, setPlanId] = useState(cafe.requestedPlanId ?? '');
    const offered = plans.filter((plan) => plan.isActive || plan.id === cafe.plan?.id);
    const chosen = offered.find((plan) => plan.id === planId && plan.id !== cafe.plan?.id);
    const over = chosen ? LIMITS.filter(({ used, limit }) => chosen[limit] !== null && cafe.usage[used] > chosen[limit]!).map(({ name }) => name.toLowerCase()) : [];
    const lost = chosen ? namesOf((cafe.plan?.features ?? FEATURES.map(({ key }) => key)).filter((key) => !chosen.features.includes(key))) : [];
    return (
        <FormDialog title="Change plan" action="Change plan" disabled={!chosen} onClose={onClose} onSave={() => save(() => platformService.changePlan(cafe.id, planId), `${cafe.name} is now on ${chosen?.name}`)}>
            <p>The new plan starts now. The due date stays the same.</p>
            <fieldset className="space-y-2">
                <legend className="sr-only">Plan</legend>
                {offered.map((plan) => {
                    const current = plan.id === cafe.plan?.id;
                    return (
                        <label key={plan.id} className={`flex gap-3 rounded-lg border border-[#d5dae1] p-3 ${current ? 'opacity-60' : 'cursor-pointer'}`}>
                            <input type="radio" name="plan" value={plan.id} checked={planId === plan.id} disabled={current} onChange={() => setPlanId(plan.id)} />
                            <span>
                                <span className="block font-semibold">{plan.name}{current && ' (current)'}{plan.id === cafe.requestedPlanId && ' (they asked for this)'}</span>
                                <span className="text-[#5b6472]">{limitText(plan)}</span>
                                <MissingFeatures features={plan.features} />
                            </span>
                        </label>
                    );
                })}
            </fieldset>
            {over.length > 0 && <p role="status" className="rounded-lg bg-[#fff0c2] p-3 text-[#6e4a00]">This cafe already has more than this plan allows ({over.join(', ')}). It keeps them, but cannot add more.</p>}
            {lost.length > 0 && <p role="status" className="rounded-lg bg-[#fff0c2] p-3 text-[#6e4a00]">They can no longer use: {lost.join(', ')}. Their data is kept for when they move back.</p>}
        </FormDialog>
    );
}

export function SuspendDialog({ cafe, onClose, save }: DialogProps) {
    const overdue = cafe.billing.state === 'OVERDUE' || cafe.billing.state === 'GRACE';
    const [unpaid, setUnpaid] = useState(overdue);
    const [reason, setReason] = useState(overdue ? 'Plan not paid' : '');
    return (
        <FormDialog title={`Suspend ${cafe.name}?`} action="Suspend" danger cancel="Keep active" disabled={reason.trim().length < 3} onClose={onClose} onSave={() => save(() => platformService.suspend(cafe.id, reason, unpaid), `${cafe.name} is suspended`)}>
            <p>Its owner and staff cannot sign in or work, and customers cannot open the menu or order. Nothing is deleted, and you can reactivate it at any time.</p>
            <Field label="Reason" hint="Only platform admins see it." required minLength={3} maxLength={300} value={reason} onChange={(event) => setReason(event.target.value)} />
            <label className="flex items-start gap-2"><input type="checkbox" className="mt-1" checked={unpaid} onChange={(event) => setUnpaid(event.target.checked)} /> Reactivate it by itself when a payment is recorded</label>
        </FormDialog>
    );
}

export function ReactivateDialog({ cafe, onClose, save }: DialogProps) {
    return (
        <FormDialog title={`Reactivate ${cafe.name}?`} action="Reactivate" cancel="Not now" onClose={onClose} onSave={() => save(() => platformService.reactivate(cafe.id), `${cafe.name} is active again`)}>
            <p>Its people can sign in again, and customers can order.</p>
        </FormDialog>
    );
}

export function EmailDialog({ cafe, person, onClose, save }: DialogProps & { person: CafeDetail['people'][number] }) {
    const [email, setEmail] = useState(person.email);
    return (
        <FormDialog title={`Correct the email of ${person.name}`} action="Change email" onClose={onClose} onSave={() => save(() => platformService.changeEmail(cafe.id, person.id, email), 'Email changed')}>
            <p>Whoever has the new address can open this account, so first make sure that you are really talking to {person.name}. Every device is signed out, and the old address gets an email about it.</p>
            <Field label="New email" type="email" required maxLength={200} value={email} onChange={(event) => setEmail(event.target.value)} />
        </FormDialog>
    );
}

export function DeleteDialog({ cafe, onClose, onDeleted }: { cafe: CafeDetail; onClose: () => void; onDeleted: () => void }) {
    const twoFactor = useAuthStore((state) => state.user?.twoFactor);
    const [name, setName] = useState('');
    const [code, setCode] = useState('');
    return (
        <FormDialog title={`Delete ${cafe.name} for good?`} action="Delete for good" danger cancel="Keep the cafe" disabled={name.trim() !== cafe.name.trim()} onClose={onClose} onSave={async () => { await platformService.deleteCafe(cafe.id, name, code); onDeleted(); }}>
            <p className="rounded-lg bg-[#fde0e3] p-3 text-[#9b1c2c]">Its branches, menu, orders, books, customers and accounts are deleted, and cannot be brought back. Download the data first if they may need it. What they paid you stays in your income.</p>
            <Field label={`Type the name to confirm: ${cafe.name}`} required autoComplete="off" value={name} onChange={(event) => setName(event.target.value)} />
            {twoFactor && <Field label="Code from your authenticator app" required autoComplete="one-time-code" value={code} onChange={(event) => setCode(event.target.value)} />}
        </FormDialog>
    );
}
