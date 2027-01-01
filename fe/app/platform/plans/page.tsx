'use client';

import { useState } from 'react';
import LoadState from '@/components/operations/LoadState';
import { DataTable, PageHeader, RowButton } from '@/components/operations/ui';
import { Field, FormDialog, usePlatformCan } from '@/components/platform/ui';
import Badge from '@/components/ui/Badge';
import Button from '@/components/ui/Button';
import { Plan, PlanInput, platformService } from '@/lib/api/platform-service';
import { useLoad } from '@/lib/hooks/use-load';
import { toast } from '@/lib/store/toast-store';
import { formatRs } from '@/lib/utils/currency';
import { countText, FEATURE_KEYS, FEATURES, missingFrom, namesOf, toggleFeature } from '@/lib/utils/features';

const NUMBERS = [
    { key: 'monthlyPrice', label: 'Price for a month (Rs.)', hint: 'Empty = not sold by the month.', min: 0, step: 0.01 },
    { key: 'yearlyPrice', label: 'Price for a year (Rs.)', hint: 'Empty = not sold by the year.', min: 0, step: 0.01 },
    { key: 'branchesLimit', label: 'Branches', hint: 'Empty = no limit.', min: 1, step: 1 },
    { key: 'seatsLimit', label: 'Staff accounts', hint: 'Empty = no limit.', min: 1, step: 1 },
    { key: 'menuItemsLimit', label: 'Menu items', hint: 'Empty = no limit.', min: 1, step: 1 },
    { key: 'aiMonthlyLimit', label: 'AI uses in a month', hint: 'Questions and menu photos. Each one uses your Claude account. Empty = no limit.', min: 1, step: 1 },
] as const;

function PlanForm({ plan, onClose, onSaved }: { plan: Plan | null; onClose: () => void; onSaved: () => void }) {
    const [form, setForm] = useState<PlanInput>(() => ({
        name: plan?.name ?? '',
        isActive: plan?.isActive ?? true,
        features: plan?.features ?? FEATURE_KEYS,
        ...(Object.fromEntries(NUMBERS.map(({ key }) => [key, String(plan?.[key] ?? '')])) as Record<(typeof NUMBERS)[number]['key'], string>),
    }));
    const has = (key: string) => form.features.includes(key);
    const taken = plan?.cafes ? plan.features.filter((key) => !has(key)) : [];
    return (
        <FormDialog title={plan ? `Edit ${plan.name}` : 'New plan'} action="Save plan" onClose={onClose} onSave={async () => { await platformService.savePlan(plan?.id ?? null, form); toast.success('Plan saved'); onSaved(); }}>
            {Boolean(plan?.cafes) && <p className="rounded-lg bg-[#fff0c2] p-3 text-[#6e4a00]">{plan!.cafes} {plan!.cafes === 1 ? 'cafe is' : 'cafes are'} on this plan. New limits and features count for them right away, and the new price from their next payment.</p>}
            <Field label="Name" required maxLength={40} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} />
            {NUMBERS.map(({ key, ...field }) => <Field key={key} type="number" {...field} value={form[key]} onChange={(event) => setForm({ ...form, [key]: event.target.value })} />)}
            <fieldset className="space-y-3">
                <legend className="mb-1 font-medium">Features</legend>
                <p className="text-[13px] text-[#5b6472]">Orders, the menu, tables, payments, staff and printing are in every plan.</p>
                {FEATURES.map((entry) => {
                    const tick = ({ key, name, text }: { key: string; name: string; text: string }) => (
                        <label key={key} className="flex cursor-pointer gap-3">
                            <input type="checkbox" checked={has(key)} onChange={() => setForm({ ...form, features: toggleFeature(form.features, entry, key) })} />
                            <span><b className="block font-semibold">{name}</b><span className="text-[#5b6472]">{text}</span></span>
                        </label>
                    );
                    if (!entry.parts) return tick(entry);
                    return (
                        <div key={entry.key} role="group" aria-label={entry.name} className="space-y-3">
                            {tick(entry)}
                            <div className="ml-1.5 space-y-3 border-l border-[#d5dae1] pl-5">
                                {entry.always && <p className="text-[13px] text-[#5b6472]">Always with it: {entry.always}.</p>}
                                {entry.parts.map(tick)}
                            </div>
                        </div>
                    );
                })}
            </fieldset>
            {taken.length > 0 && <p role="status" className="rounded-lg bg-[#fff0c2] p-3 text-[#6e4a00]">{plan!.cafes} {plan!.cafes === 1 ? 'cafe loses' : 'cafes lose'}: {namesOf(taken).join(', ')}. Their data is kept, and is back when you tick it again.</p>}
            {plan?.slug === 'starter'
                ? <p>New cafes start on this plan, so it is always offered.</p>
                : <label className="flex items-center gap-2"><input type="checkbox" checked={form.isActive} onChange={(event) => setForm({ ...form, isActive: event.target.checked })} /> Offer this plan to cafes</label>}
        </FormDialog>
    );
}

export default function PlatformPlansPage() {
    const canChange = usePlatformCan('plans');
    const { data, failed, reload } = useLoad(() => platformService.plans(), []);
    const [editing, setEditing] = useState<Plan | 'new' | null>(null);
    const price = (value: number | null) => (value === null ? 'Not sold' : formatRs(value));

    return (
        <>
            <PageHeader title="Plans" description="What cafes can choose, what it costs, and what it allows.">
                {canChange && <Button size="sm" onClick={() => setEditing('new')}>New plan</Button>}
            </PageHeader>
            {!data ? <LoadState failed={failed} onRetry={() => void reload()} /> : (
                <div className="panel">
                    <DataTable
                        rows={data}
                        empty="No plans yet."
                        columns={[
                            { label: 'Plan', render: (plan) => <>{plan.name} {!plan.isActive && <Badge>Not offered</Badge>}</> },
                            { label: 'Month', numeric: true, render: (plan) => price(plan.monthlyPrice) },
                            { label: 'Year', numeric: true, render: (plan) => price(plan.yearlyPrice) },
                            { label: 'Branches', numeric: true, render: (plan) => plan.branchesLimit ?? 'No limit' },
                            { label: 'Staff', numeric: true, render: (plan) => plan.seatsLimit ?? 'No limit' },
                            { label: 'Menu items', numeric: true, render: (plan) => plan.menuItemsLimit ?? 'No limit' },
                            { label: 'AI a month', numeric: true, render: (plan) => (plan.features.includes('ai') ? (plan.aiMonthlyLimit ?? 'No limit') : '-') },
                            { label: 'Features', render: (plan) => { const missing = missingFrom(plan.features); return <span title={missing.length ? `Without ${missing.join(', ')}` : undefined}>{countText(plan.features)}</span>; } },
                            { label: 'Cafes on it', numeric: true, render: (plan) => plan.cafes ?? 0 },
                        ]}
                        actions={canChange ? (plan) => <RowButton onClick={() => setEditing(plan)}>Edit</RowButton> : undefined}
                    />
                </div>
            )}
            {editing && <PlanForm plan={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void reload(); }} />}
        </>
    );
}
