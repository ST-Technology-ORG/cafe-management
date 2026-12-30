'use client';

import { ReactNode } from 'react';
import Link from 'next/link';
import { BarList, MonthChart } from '@/components/operations/charts';
import LoadState from '@/components/operations/LoadState';
import { PageHeader, Panel, StatCards } from '@/components/operations/ui';
import { BillingBadge, dueText, LIMITS } from '@/components/platform/ui';
import { platformService } from '@/lib/api/platform-service';
import { useLoad } from '@/lib/hooks/use-load';
import { formatRs } from '@/lib/utils/currency';

const RISKS = { QUIET: (days: number) => `No orders for ${days} days`, NO_MENU: (days: number) => `Joined ${days} days ago, no menu yet`, NO_ORDERS: (days: number) => `Joined ${days} days ago, no orders yet` };

function CafeList({ title, note, empty, rows }: { title: string; note?: string; empty: string; rows: { id: string; name: string; text: ReactNode; side?: ReactNode }[] }) {
    return (
        <Panel title={title} note={note}>
            {rows.length === 0 ? <p className="px-4 py-8 text-center text-sm text-[#5b6472]">{empty}</p> : (
                <ul className="max-h-96 divide-y divide-[#e5e8ec] overflow-y-auto text-sm">
                    {rows.map((row) => (
                        <li key={row.id} className="flex items-center justify-between gap-3 px-4 py-3">
                            <div className="min-w-0">
                                <Link href={`/platform/cafes/${row.id}`} className="block truncate font-semibold text-brand-600 hover:underline">{row.name}</Link>
                                <span className="text-[13px] text-[#5b6472]">{row.text}</span>
                            </div>
                            {row.side}
                        </li>
                    ))}
                </ul>
            )}
        </Panel>
    );
}

export default function PlatformOverviewPage() {
    const { data, failed, reload } = useLoad(() => platformService.insights(), []);
    if (!data) return <LoadState failed={failed} onRetry={() => void reload()} />;
    const thisMonth = data.months[data.months.length - 1];
    // Staff who may not see money get no income at all from the server.
    const { monthlyValue } = data;
    const seesMoney = monthlyValue !== null;

    return (
        <>
            <PageHeader title="Overview" description="How the whole platform is doing." />
            <StatCards
                stats={[
                    ...(seesMoney ? [
                        { label: 'Income this month', value: formatRs(thisMonth.income), icon: 'cash' as const },
                        { label: 'Paying cafes, per month', value: formatRs(monthlyValue), icon: 'trend' as const, note: 'At monthly plan prices' },
                    ] : []),
                    { label: 'Paying cafes', value: data.paying, icon: 'check', note: `${data.trials} on a free trial` },
                    { label: 'All cafes', value: data.totalCafes, icon: 'shop', note: `${thisMonth.cafes} joined this month` },
                    { label: 'Sales of all cafes, 30 days', value: formatRs(data.totalSales), icon: 'chart', note: `${data.totalOrders.toLocaleString('en-IN')} paid orders` },
                ]}
            />
            <div className="grid gap-4 lg:grid-cols-2">
                <CafeList
                    title="Overdue"
                    note="Past the grace days."
                    empty="Nobody is overdue."
                    rows={data.overdue.map((row) => ({ id: row.id, name: row.name, text: dueText(row), side: <BillingBadge billing={row} /> }))}
                />
                <CafeList
                    title="Payment coming up"
                    empty="Nothing is due soon."
                    rows={data.dueSoon.map((row) => ({ id: row.id, name: row.name, text: dueText(row), side: <BillingBadge billing={row} /> }))}
                />
                {data.planRequests.length > 0 && (
                    <CafeList title="Asked for another plan" empty="" rows={data.planRequests.map((row) => ({ id: row.id, name: row.name, text: `${row.from ?? 'No plan'} to ${row.to}` }))} />
                )}
                <CafeList title="At risk" note="They may stop using the system." empty="Every cafe is active." rows={data.atRisk.map((row) => ({ id: row.id, name: row.name, text: RISKS[row.reason](row.days) }))} />
                <CafeList
                    title="Close to a plan limit"
                    note="Good cafes to offer a bigger plan."
                    empty="Nobody is close to a limit."
                    rows={data.nearLimit.map((row) => ({ id: row.id, name: row.name, text: `${row.plan}. ${row.near.map((entry) => `${LIMITS.find((limit) => limit.used === entry.what)?.name}: ${entry.used} of ${entry.limit}`).join(', ')}` }))}
                />
            </div>
            <div className="mt-4 grid gap-4 lg:grid-cols-2">
                {seesMoney && <MonthChart title="Income from plans" money points={data.months.map((row) => ({ month: row.month, value: row.income ?? 0 }))} />}
                <MonthChart title="New cafes" points={data.months.map((row) => ({ month: row.month, value: row.cafes }))} />
            </div>
            <div className="mt-4"><BarList title="Top cafes by sales, 30 days" empty="No paid orders in the last 30 days." rows={data.topCafes.map((row) => ({ id: row.id, name: row.name, note: `${row.orders} paid orders`, value: row.sales }))} /></div>
        </>
    );
}
