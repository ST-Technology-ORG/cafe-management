'use client';

import { useState } from 'react';
import LoadState from '@/components/operations/LoadState';
import { DataTable, PageHeader, Panel } from '@/components/operations/ui';
import Icon, { IconName } from '@/components/shell/Icon';
import Badge from '@/components/ui/Badge';
import { Alerts, insightsService } from '@/lib/api/insights-service';
import { useLoad } from '@/lib/hooks/use-load';
import { useAuthStore } from '@/lib/store/auth-store';
import { formatRs } from '@/lib/utils/currency';
import { formatDate } from '@/lib/utils/format';

const ICONS: Record<Alerts['alerts'][number]['kind'], IconName> = { CANCELLED: 'close', DISCOUNT: 'tag', UNDONE: 'collapse', CASH: 'cash', UNPAID: 'clock' };
const PERIODS = [{ days: 1, name: 'Last 24 hours' }, { days: 7, name: 'Last 7 days' }, { days: 30, name: 'Last 30 days' }];

export default function AlertsPage() {
    const branchId = useAuthStore((state) => state.selectedBranchId);
    const [days, setDays] = useState(7);
    const { data, failed, reload } = useLoad(async () => (branchId ? insightsService.alerts(branchId, days) : null), [branchId, days]);

    return (
        <>
            <PageHeader title="Things to check" description="Unusual cancellations, discounts, undone payments and missing cash. Only you see this page.">
                <select value={days} onChange={(event) => setDays(Number(event.target.value))} aria-label="Period" className="h-10 rounded-lg border px-3 text-sm">
                    {PERIODS.map((period) => <option key={period.days} value={period.days}>{period.name}</option>)}
                </select>
            </PageHeader>
            {!data ? <LoadState failed={failed} onRetry={() => void reload()} /> : (
                <div className="space-y-4">
                    {data.alerts.length === 0 ? <p className="panel px-4 py-12 text-center text-sm text-[#5b6472]">Nothing unusual. Count your cash in Accounting now and then, so that missing money shows up here too.</p> : (
                        <>
                            <p className="text-sm text-[#5b6472]">Each of these can have a good reason. Ask first.</p>
                            <ul className="panel divide-y divide-[#e5e8ec]">
                                {data.alerts.map((alert) => (
                                    <li key={alert.id} className="flex gap-3 px-4 py-3 text-sm">
                                        <span className={`grid h-9 w-9 flex-none place-items-center rounded-lg ${alert.level === 'high' ? 'bg-[#fde0e3] text-[#9b1c2c]' : 'bg-[#fff0c2] text-[#6e4a00]'}`}><Icon name={ICONS[alert.kind]} /></span>
                                        <div className="min-w-0 flex-1">
                                            <p className="font-semibold">{alert.title} {alert.level === 'high' && <Badge variant="danger">Look at this first</Badge>}</p>
                                            <p className="break-words">{alert.text}</p>
                                        </div>
                                        <time dateTime={alert.at} className="flex-none text-[13px] text-[#5b6472]">{formatDate(alert.at, 'd MMM, h:mm a')}</time>
                                    </li>
                                ))}
                            </ul>
                        </>
                    )}
                    {data.people.length > 0 && (
                        <Panel title="By person" note="All of them, also the ones that are normal.">
                            <DataTable
                                rows={data.people}
                                empty=""
                                columns={[
                                    { label: 'Name', render: (row) => row.name },
                                    { label: 'Cancelled', numeric: true, render: (row) => (row.cancelled ? `${row.cancelled}, ${formatRs(row.cancelledValue)}` : '-') },
                                    { label: 'Discounts given', numeric: true, render: (row) => (row.discounts ? `${row.discounts}, ${formatRs(row.discountValue)}` : '-') },
                                    { label: 'Payments undone', numeric: true, render: (row) => row.undone || '-' },
                                    { label: 'Cash missing', numeric: true, render: (row) => (row.cashShort ? formatRs(row.cashShort) : '-') },
                                ]}
                            />
                        </Panel>
                    )}
                </div>
            )}
        </>
    );
}
