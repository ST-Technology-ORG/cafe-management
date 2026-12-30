'use client';

import { useState } from 'react';
import LoadState from '@/components/operations/LoadState';
import { DataTable, PageHeader, Panel } from '@/components/operations/ui';
import { BillingBadge, dueText, limitText, METHODS, MissingFeatures, UsageList } from '@/components/platform/ui';
import Badge from '@/components/ui/Badge';
import Button from '@/components/ui/Button';
import { errorMessage } from '@/lib/api/operations-service';
import { Plan, platformService } from '@/lib/api/platform-service';
import { useLoad } from '@/lib/hooks/use-load';
import { useAuthStore } from '@/lib/store/auth-store';
import { toast } from '@/lib/store/toast-store';
import { formatRs } from '@/lib/utils/currency';
import { formatDate } from '@/lib/utils/format';

const priceText = ({ monthlyPrice, yearlyPrice }: Plan) =>
    [monthlyPrice !== null && `${formatRs(monthlyPrice)} a month`, yearlyPrice !== null && `${formatRs(yearlyPrice)} a year`].filter(Boolean).join(' or ') || 'Ask us for the price';

export default function BillingPage() {
    const viewing = useAuthStore((state) => state.user?.viewing);
    const { data, failed, reload } = useLoad(() => platformService.ownBilling(), []);
    const [busy, setBusy] = useState('');
    if (!data) return <LoadState failed={failed} onRetry={() => void reload()} />;
    const { plan, billing, supportContact } = data;

    const ask = async (wanted: Plan) => {
        setBusy(wanted.id);
        try {
            await platformService.requestPlan(wanted.id);
            toast.success(`We got your request for ${wanted.name}`);
            await reload();
        } catch (error) {
            toast.error(errorMessage(error, 'Your request could not be sent'));
        }
        setBusy('');
    };

    return (
        <div className="max-w-4xl">
            <PageHeader title="Plan and billing" description={supportContact ? `To pay or ask something: ${supportContact}` : 'Your plan, what it allows and what you paid.'} />
            <div className="space-y-4">
                <Panel title={plan ? `Your plan: ${plan.name}` : 'You have no plan'} action={<BillingBadge billing={billing} />}>
                    <div className="flex justify-between gap-3 border-b border-[#e5e8ec] px-4 py-3 text-sm">
                        <span>{billing.isTrial ? 'Free trial ends' : 'Next payment'}</span>
                        <span className="text-right font-semibold">{billing.dueAt ? dueText(billing) : 'Nothing to pay'}</span>
                    </div>
                    <UsageList usage={data.usage} plan={plan} />
                </Panel>
                <Panel title="Plans" note="Ask for a plan here. We change it for you once the payment is agreed.">
                    <ul className="divide-y divide-[#e5e8ec] text-sm">
                        {data.plans.map((entry) => (
                            <li key={entry.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                                <div className="min-w-52 flex-1">
                                    <p className="font-semibold">{entry.name}</p>
                                    <p>{priceText(entry)}</p>
                                    <p className="text-[13px] text-[#5b6472]">{limitText(entry)}</p>
                                    <p className="text-[13px]"><MissingFeatures features={entry.features} /></p>
                                </div>
                                {entry.id === plan?.id ? <Badge variant="success">Your plan</Badge> : entry.id === data.requestedPlanId ? <Badge variant="info">You asked for this</Badge> : (
                                    <Button size="sm" variant="outline" disabled={viewing || busy !== ''} isLoading={busy === entry.id} onClick={() => void ask(entry)}>Ask for this plan</Button>
                                )}
                            </li>
                        ))}
                    </ul>
                </Panel>
                <Panel title="Your payments">
                    <DataTable
                        rows={data.payments}
                        empty="No payments yet."
                        columns={[
                            { label: 'Paid on', render: (row) => formatDate(row.paidOn.slice(0, 10) + 'T00:00', 'd MMM yyyy') },
                            { label: 'For', render: (row) => <>{row.planName}, {formatDate(row.periodStart, 'd MMM yyyy')} to {formatDate(row.periodEnd, 'd MMM yyyy')}</> },
                            { label: 'How', render: (row) => <>{METHODS[row.method] ?? row.method}{row.reference && `, ${row.reference}`}</> },
                            { label: 'Amount', numeric: true, render: (row) => formatRs(row.amount) },
                        ]}
                    />
                </Panel>
            </div>
        </div>
    );
}
