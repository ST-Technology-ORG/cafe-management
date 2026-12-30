'use client';

import { FormEvent, useState } from 'react';
import Link from 'next/link';
import LoadState from '@/components/operations/LoadState';
import { DataTable, PageHeader, StatCards } from '@/components/operations/ui';
import AddCafe from '@/components/platform/AddCafe';
import { BillingBadge, dueText, usePlatformCan } from '@/components/platform/ui';
import Badge from '@/components/ui/Badge';
import Button from '@/components/ui/Button';
import { platformService } from '@/lib/api/platform-service';
import { useLoad } from '@/lib/hooks/use-load';
import { formatRs } from '@/lib/utils/currency';
import { formatDate, formatTimeAgo } from '@/lib/utils/format';

const input = 'h-10 rounded-lg border px-3 text-sm';

export default function PlatformCafesPage() {
    const canChange = usePlatformCan('cafes');
    const [adding, setAdding] = useState(false);
    const [typed, setTyped] = useState('');
    const [filters, setFilters] = useState({ search: '', status: '', page: 1 });
    const { data, failed, reload } = useLoad(
        () => platformService.cafes({ search: filters.search || undefined, status: filters.status || undefined, page: filters.page }),
        [filters]
    );
    const search = (text: string) => setFilters((current) => ({ ...current, search: text.trim(), page: 1 }));

    return (
        <>
            <PageHeader title="Cafes" description="Every cafe that uses the system.">
                {canChange && <Button size="sm" onClick={() => setAdding(true)}>Add a cafe</Button>}
            </PageHeader>
            {adding && <AddCafe onClose={() => { setAdding(false); void reload(); }} />}
            {data && (
                <StatCards
                    stats={[
                        { label: 'All cafes', value: data.stats.total, icon: 'shop' },
                        { label: 'Active', value: data.stats.active, icon: 'check' },
                        { label: 'Suspended', value: data.stats.suspended, icon: 'close' },
                        { label: 'Joined in 30 days', value: data.stats.recent, icon: 'trend' },
                    ]}
                />
            )}
            <div className="mb-4 flex flex-wrap gap-2">
                <form role="search" onSubmit={(event: FormEvent) => { event.preventDefault(); search(typed); }} className="min-w-48 flex-1">
                    <input type="search" value={typed} onChange={(event) => { setTyped(event.target.value); if (!event.target.value) search(''); }} placeholder="Search a cafe, person or email, then press Enter" aria-label="Search cafes" className={`${input} w-full`} />
                </form>
                <select value={filters.status} onChange={(event) => setFilters({ ...filters, status: event.target.value, page: 1 })} aria-label="Status" className={input}>
                    <option value="">Any status</option>
                    <option value="active">Active</option>
                    <option value="suspended">Suspended</option>
                </select>
            </div>
            {!data || failed ? <LoadState failed={failed} onRetry={() => void reload()} /> : (
                <>
                    <div className="panel">
                        <DataTable
                            rows={data.rows}
                            empty={filters.search || filters.status ? 'Nothing matches.' : 'No cafes yet.'}
                            columns={[
                                {
                                    label: 'Cafe',
                                    render: (cafe) => (
                                        <>
                                            <Link href={`/platform/cafes/${cafe.id}`} className="text-brand-600 hover:underline">{cafe.name}</Link>
                                            <span className="block text-[13px] font-normal text-[#5b6472]">{cafe.owner?.email ?? 'No owner account'}</span>
                                        </>
                                    ),
                                },
                                { label: 'Status', render: (cafe) => (cafe.suspendedAt ? <Badge variant="danger">Suspended</Badge> : <Badge variant="success">Active</Badge>) },
                                { label: 'Plan', render: (cafe) => <>{cafe.plan?.name ?? 'None'} <BillingBadge billing={cafe.billing} /></> },
                                { label: 'Due', render: (cafe) => dueText(cafe.billing) },
                                { label: 'Paid, 30 days', numeric: true, render: (cafe) => formatRs(cafe.recentSales) },
                                { label: 'Last order', render: (cafe) => (cafe.lastOrderAt ? formatTimeAgo(cafe.lastOrderAt) : 'Never') },
                                { label: 'Joined', render: (cafe) => formatDate(cafe.createdAt, 'd MMM yyyy') },
                            ]}
                        />
                    </div>
                    {data.pages > 1 && (
                        <div className="mt-4 flex items-center justify-center gap-3 text-sm">
                            <Button size="sm" variant="outline" disabled={filters.page <= 1} onClick={() => setFilters({ ...filters, page: filters.page - 1 })}>Previous</Button>
                            Page {data.page} of {data.pages}
                            <Button size="sm" variant="outline" disabled={filters.page >= data.pages} onClick={() => setFilters({ ...filters, page: filters.page + 1 })}>Next</Button>
                        </div>
                    )}
                </>
            )}
        </>
    );
}
