'use client';

import { useState } from 'react';
import PlanLink from '@/components/shell/PlanLink';
import LoadState from '@/components/operations/LoadState';
import { DataTable, PageHeader, Panel, StatCards } from '@/components/operations/ui';
import Badge from '@/components/ui/Badge';
import Button from '@/components/ui/Button';
import { Buying, insightsService } from '@/lib/api/insights-service';
import { useLoad } from '@/lib/hooks/use-load';
import { useAuthStore } from '@/lib/store/auth-store';
import { toast } from '@/lib/store/toast-store';
import { formatRs } from '@/lib/utils/currency';
import { formatDate } from '@/lib/utils/format';
import { formatQuantity } from '@/lib/utils/units';

const PERIODS = [{ days: 1, name: 'For tomorrow' }, { days: 2, name: 'For 2 days' }, { days: 3, name: 'For 3 days' }, { days: 7, name: 'For a week' }];
const day = (value: string) => formatDate(`${value}T00:00`, 'EEE, d MMM');
const asText = (data: Buying) => [`To buy, ${day(data.from)}${data.to === data.from ? '' : ` to ${day(data.to)}`}`, ...data.rows.map((row) => `- ${row.name}: ${formatQuantity(row.buy)} ${row.unit}`)].join('\n');

export default function BuyingPage() {
    const branchId = useAuthStore((state) => state.selectedBranchId);
    const [days, setDays] = useState(1);
    const { data, failed, reload } = useLoad(async () => (branchId ? insightsService.buying(branchId, days) : null), [branchId, days]);
    const copy = () => data && navigator.clipboard.writeText(asText(data)).then(() => toast.success('List copied'), () => toast.error('Could not copy the list'));

    return (
        <>
            <PageHeader title="Buying list" description="What to buy, from what you usually sell, your recipes and your stock.">
                <select value={days} onChange={(event) => setDays(Number(event.target.value))} aria-label="How many days" className="h-10 rounded-lg border px-3 text-sm">
                    {PERIODS.map((period) => <option key={period.days} value={period.days}>{period.name}</option>)}
                </select>
                {data && data.rows.length > 0 && (
                    <>
                        <Button size="sm" variant="outline" onClick={() => void copy()}>Copy list</Button>
                        <a href={`https://wa.me/?text=${encodeURIComponent(asText(data))}`} target="_blank" rel="noreferrer" className="btn-outline inline-flex items-center rounded-xl px-3 py-2 text-sm font-semibold">Send by WhatsApp</a>
                    </>
                )}
            </PageHeader>
            {!data ? <LoadState failed={failed} onRetry={() => void reload()} /> : (
                <div className="space-y-4">
                    {data.historyDays < 14 && <p role="status" className="rounded-lg bg-[#fff0c2] p-3 text-sm text-[#6e4a00]">{data.historyDays === 0 ? 'There are no sales yet, so this only fills up what is below its reorder level.' : `This comes from ${data.historyDays} days of sales, so it is a rough guess. It gets better after two weeks, when it knows your weekdays.`}</p>}
                    <StatCards
                        stats={[
                            { label: 'Things to buy', value: data.rows.length, icon: 'bag' },
                            { label: 'Will run out', value: data.rows.filter((row) => row.urgent).length, icon: 'bell' },
                            { label: 'About', value: formatRs(data.totalCost), icon: 'cash', note: 'At your last prices' },
                        ]}
                    />
                    <div className="panel">
                        <DataTable
                            rows={data.rows}
                            empty="You have enough of everything."
                            columns={[
                                { label: 'Item', render: (row) => <>{row.name} {row.urgent && <Badge variant="danger">Will run out</Badge>}{row.dishes.length > 0 && <span className="block text-[13px] font-normal text-[#5b6472]">For {row.dishes.join(', ')}</span>}</> },
                                { label: 'In stock', numeric: true, render: (row) => `${formatQuantity(row.stock)} ${row.unit}` },
                                { label: 'Needed', numeric: true, render: (row) => (row.needed ? `${formatQuantity(row.needed)} ${row.unit}` : '-') },
                                { label: 'Ordered', numeric: true, render: (row) => (row.onTheWay ? `${formatQuantity(row.onTheWay)} ${row.unit}` : '-') },
                                { label: 'Buy', numeric: true, render: (row) => <b>{formatQuantity(row.buy)} {row.unit}</b> },
                                { label: 'About', numeric: true, render: (row) => (row.cost === null ? '-' : formatRs(row.cost)) },
                                { label: 'Supplier', render: (row) => (row.supplier ? <>{row.supplier.name}{row.supplier.phone && <a href={`tel:${row.supplier.phone}`} className="block text-[13px] text-brand-600">{row.supplier.phone}</a>}</> : '-') },
                            ]}
                        />
                    </div>
                    <p className="text-[13px] text-[#5b6472]">It adds 15% to what you should need, and keeps your reorder level in stock. When you have bought something, add it in <PlanLink feature="inventory.purchases" href="/admin/purchases" className="font-semibold text-brand-600" otherwise="Stock Items">Purchases</PlanLink>.</p>
                    {data.expected.length > 0 && (
                        <Panel title="What you will probably sell">
                            <p className="p-4 text-sm">{data.expected.filter((dish) => Math.round(dish.plates) > 0).slice(0, 25).map((dish) => `${dish.name} ${Math.round(dish.plates)}`).join(', ') || 'Less than one of each dish.'}</p>
                            {data.withoutRecipe.length > 0 && <p className="border-t border-[#e5e8ec] px-4 py-3 text-[13px] text-[#8a5300]">Without a recipe, so not in the list: {data.withoutRecipe.slice(0, 15).join(', ')}{data.withoutRecipe.length > 15 && ` and ${data.withoutRecipe.length - 15} more`}.</p>}
                        </Panel>
                    )}
                </div>
            )}
        </>
    );
}
