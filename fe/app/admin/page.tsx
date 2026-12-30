'use client';

import { useState } from 'react';
import GettingStarted from '@/components/admin/GettingStarted';
import FinanceTab from '@/components/dashboard/FinanceTab';
import InventoryTab from '@/components/dashboard/InventoryTab';
import OrderTab from '@/components/dashboard/OrderTab';
import OverviewTab from '@/components/dashboard/OverviewTab';
import LoadState from '@/components/operations/LoadState';
import { toDateInput } from '@/components/operations/ResourcePage';
import { PageHeader, Tabs } from '@/components/operations/ui';
import { reportService } from '@/lib/api/report-service';
import { useLoad } from '@/lib/hooks/use-load';
import { useAuthStore } from '@/lib/store/auth-store';
import { inPlan } from '@/lib/utils/features';

const TABS = [
    { id: 'overview', name: 'Overview', icon: 'home', Page: OverviewTab, feature: null },
    { id: 'finance', name: 'Finance', icon: 'wallet', Page: FinanceTab, feature: 'accounting' },
    { id: 'order', name: 'Order', icon: 'orders', Page: OrderTab, feature: null },
    { id: 'inventory', name: 'Inventory', icon: 'box', Page: InventoryTab, feature: 'inventory' },
] as const;

const daysAgo = (days: number) => {
    const date = new Date();
    date.setDate(date.getDate() - days);
    return toDateInput(date);
};

const PERIODS = [
    { id: 'today', name: 'Today', range: () => [daysAgo(0), daysAgo(0)] },
    { id: 'yesterday', name: 'Yesterday', range: () => [daysAgo(1), daysAgo(1)] },
    { id: '7', name: 'Last 7 days', range: () => [daysAgo(6), daysAgo(0)] },
    { id: '30', name: 'Last 30 days', range: () => [daysAgo(29), daysAgo(0)] },
    { id: 'month', name: 'This month', range: () => [`${daysAgo(0).slice(0, 8)}01`, daysAgo(0)] },
];

export default function AdminDashboardPage() {
    const branchId = useAuthStore((state) => state.selectedBranchId);
    const hasManyBranches = useAuthStore((state) => (state.user?.branches?.length ?? 0) > 1);
    const user = useAuthStore((state) => state.user);
    const tabs = TABS.filter(({ feature }) => !feature || inPlan(user, feature));
    const [tab, setTab] = useState<(typeof TABS)[number]['id']>('overview');
    const [period, setPeriod] = useState('7');
    const [allBranches, setAllBranches] = useState(false);
    const scope = allBranches ? undefined : (branchId ?? undefined);

    const { data, failed, reload } = useLoad(async () => {
        const [from, to] = PERIODS.find((entry) => entry.id === period)!.range();
        return reportService.getDashboard({ branchId: scope, from, to });
    }, [scope, period], 60000);

    const { Page } = tabs.find((entry) => entry.id === tab) ?? TABS[0];
    const control = 'h-10 rounded-lg border px-3 text-sm';

    return (
        <div>
            <PageHeader title="Dashboard" description="How your cafe is doing, at a glance.">
                {hasManyBranches && (
                    <select value={allBranches ? 'all' : 'one'} onChange={(event) => setAllBranches(event.target.value === 'all')} aria-label="Branches included" className={control}>
                        <option value="one">Selected branch</option>
                        <option value="all">All branches</option>
                    </select>
                )}
                <select value={period} onChange={(event) => setPeriod(event.target.value)} aria-label="Period" className={control}>
                    {PERIODS.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
                </select>
            </PageHeader>
            <GettingStarted />
            <Tabs label="Dashboard sections" tabs={tabs} value={tab} onChange={setTab} />
            {data && failed && <p role="alert" className="mb-4 rounded-lg bg-[#fff0c2] px-4 py-3 text-sm text-[#6e4a00]">Connection lost. These numbers may be out of date.</p>}
            {data ? <Page data={data} /> : <LoadState failed={failed} onRetry={() => void reload()} />}
        </div>
    );
}
