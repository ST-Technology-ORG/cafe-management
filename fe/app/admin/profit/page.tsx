'use client';

import { useState } from 'react';
import PlanLink from '@/components/shell/PlanLink';
import LoadState from '@/components/operations/LoadState';
import { DataTable, PageHeader, Panel, StatCards } from '@/components/operations/ui';
import Badge from '@/components/ui/Badge';
import { DishProfit, insightsService } from '@/lib/api/insights-service';
import { useLoad } from '@/lib/hooks/use-load';
import { useAuthStore } from '@/lib/store/auth-store';
import { formatRs } from '@/lib/utils/currency';

const TARGETS = [50, 55, 60, 65, 70, 75, 80];

function Margin({ row }: { row: DishProfit }) {
    if (row.margin === null) return <span title={`No cost for ${row.unknown.join(', ')}`} className="text-[#8a5300]">Cost missing</span>;
    return <Badge variant={row.margin <= 0 ? 'danger' : row.suggestedPrice ? 'warning' : 'success'}>{row.margin}%</Badge>;
}

export default function ProfitPage() {
    const branchId = useAuthStore((state) => state.selectedBranchId);
    const [target, setTarget] = useState(65);
    const { data, failed, reload } = useLoad(async () => (branchId ? insightsService.profit(branchId, target) : null), [branchId, target]);

    return (
        <>
            <PageHeader title="Profit per dish" description="What each dish earns after its ingredients, at what they cost you now.">
                <label className="flex items-center gap-2 text-sm">Profit I want
                    <select value={target} onChange={(event) => setTarget(Number(event.target.value))} className="h-10 rounded-lg border px-3 text-sm">
                        {TARGETS.map((value) => <option key={value} value={value}>{value}%</option>)}
                    </select>
                </label>
            </PageHeader>
            {!data ? <LoadState failed={failed} onRetry={() => void reload()} /> : (
                <div className="space-y-4">
                    <StatCards
                        stats={[
                            { label: `Profit, ${data.days} days`, value: formatRs(data.totalProfit), icon: 'trend' },
                            { label: 'Below the profit you want', value: data.rows.filter((row) => row.suggestedPrice).length, icon: 'tag' },
                            { label: 'Ingredients got dearer', value: data.rows.filter((row) => row.risen.length > 0).length, icon: 'cash' },
                            { label: 'Without a recipe', value: data.withoutRecipe.length, icon: 'book' },
                        ]}
                    />
                    <div className="panel">
                        <DataTable
                            rows={data.rows}
                            empty="Add recipes first. They say what goes into a dish, and so what it costs."
                            columns={[
                                { label: 'Dish', render: (row) => <>{row.name}{row.risen.length > 0 && <span className="block text-[13px] font-normal text-[#b42336]">{row.risen.map((item) => `${item.name} +${item.percent}%`).join(', ')}</span>}</> },
                                { label: 'Price', numeric: true, render: (row) => formatRs(row.price) },
                                { label: 'Ingredients', numeric: true, render: (row) => formatRs(row.cost) },
                                { label: 'Profit each', numeric: true, render: (row) => (row.profitEach === null ? '-' : formatRs(row.profitEach)) },
                                { label: 'Of the price', numeric: true, render: (row) => <Margin row={row} /> },
                                { label: 'Sold', numeric: true, render: (row) => row.sold },
                                { label: 'Profit', numeric: true, render: (row) => (row.profit === null ? '-' : formatRs(row.profit)) },
                                { label: 'Better price', numeric: true, render: (row) => (row.suggestedPrice ? <b>{formatRs(row.suggestedPrice)}</b> : '-') },
                            ]}
                        />
                    </div>
                    <p className="text-[13px] text-[#5b6472]">Rent, salaries and gas are not included{data.hasVat ? '. VAT is taken out of the profit' : ''}. The better price is what leaves {data.targetPercent}% as profit; look at what others charge before you use it.</p>
                    {data.withoutRecipe.length > 0 && (
                        <Panel title="Dishes without a recipe" note="Their profit is not known. The best sellers come first." action={<PlanLink feature="inventory.recipes" href="/admin/recipes" className="text-sm font-semibold text-brand-600">Add recipes</PlanLink>}>
                            <p className="p-4 text-sm">{data.withoutRecipe.slice(0, 20).map((dish) => `${dish.name}${dish.sold ? ` (${dish.sold} sold)` : ''}`).join(', ')}{data.withoutRecipe.length > 20 && ` and ${data.withoutRecipe.length - 20} more`}</p>
                        </Panel>
                    )}
                </div>
            )}
        </>
    );
}
