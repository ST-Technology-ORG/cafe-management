'use client';

import { FormEvent, useState } from 'react';
import LoadState from '@/components/operations/LoadState';
import { PageHeader } from '@/components/operations/ui';
import Icon, { IconName } from '@/components/shell/Icon';
import Button from '@/components/ui/Button';
import { errorMessage } from '@/lib/api/operations-service';
import { Activity, settingsService } from '@/lib/api/settings-service';
import { useLoad } from '@/lib/hooks/use-load';
import { toast } from '@/lib/store/toast-store';
import { formatDate } from '@/lib/utils/format';

const AREAS: Record<string, { name: string; icon: IconName }> = {
    payments: { name: 'Payments', icon: 'cash' },
    orders: { name: 'Orders and bookings', icon: 'orders' },
    menu: { name: 'Menu', icon: 'menu' },
    stock: { name: 'Stock', icon: 'box' },
    loyalty: { name: 'Loyalty', icon: 'gift' },
    accounting: { name: 'Accounting', icon: 'book' },
    staff: { name: 'Staff', icon: 'staff' },
    branches: { name: 'Branches and tables', icon: 'shop' },
    settings: { name: 'Settings', icon: 'gear' },
    signin: { name: 'Sign-ins', icon: 'users' },
};
const PERIODS = [{ days: 1, name: 'Today' }, { days: 7, name: 'Last 7 days' }, { days: 30, name: 'Last 30 days' }, { days: 0, name: 'Any time' }];
const input = 'h-10 rounded-lg border px-3 text-sm';

const startOf = (days: number) => {
    if (!days) return undefined;
    const date = new Date();
    date.setHours(0, 0, 0, 0);
    date.setDate(date.getDate() - days + 1);
    return date.toISOString();
};

export default function ActivityPage() {
    const [area, setArea] = useState('');
    const [days, setDays] = useState(7);
    const [typed, setTyped] = useState('');
    const [search, setSearch] = useState('');
    const filters = { area: area || undefined, search: search || undefined, from: startOf(days) };
    const key = JSON.stringify(filters);
    const { data, failed, reload } = useLoad(async () => ({ key, ...(await settingsService.activity(filters)) }), [key]);
    // Older pages belong to the filters they were loaded with.
    const [older, setOlder] = useState<{ key: string; rows: Activity[]; page: number; more: boolean } | null>(null);
    const [busy, setBusy] = useState(false);
    const extra = older?.key === key ? older : null;
    const rows = [...(data?.rows ?? []), ...(extra?.rows ?? [])].filter((row, index, all) => all.findIndex((other) => other.id === row.id) === index);
    const more = extra ? extra.more : data?.more;

    const loadOlder = async () => {
        setBusy(true);
        const page = (extra?.page ?? 1) + 1;
        try {
            const next = await settingsService.activity({ ...filters, page });
            setOlder({ key, page, more: next.more, rows: [...(extra?.rows ?? []), ...next.rows] });
        } catch (error) {
            toast.error(errorMessage(error, 'Older activity could not be loaded'));
        }
        setBusy(false);
    };

    const byDay = new Map<string, Activity[]>();
    rows.forEach((row) => {
        const day = formatDate(row.createdAt, 'EEEE, d MMM yyyy');
        byDay.set(day, [...(byDay.get(day) ?? []), row]);
    });

    return (
        <div className="max-w-4xl">
            <PageHeader title="Activity log" description="Who did what in your cafe. Nobody can change or delete it here." />
            <div className="mb-4 flex flex-wrap gap-2">
                <form role="search" onSubmit={(event: FormEvent) => { event.preventDefault(); setSearch(typed.trim()); }} className="min-w-48 flex-1">
                    <input type="search" value={typed} onChange={(event) => { setTyped(event.target.value); if (!event.target.value) setSearch(''); }} placeholder="Search a person, dish or order, then press Enter" aria-label="Search the activity log" className={`${input} w-full`} />
                </form>
                <select value={area} onChange={(event) => setArea(event.target.value)} aria-label="Kind of activity" className={input}>
                    <option value="">Everything</option>
                    {Object.entries(AREAS).map(([id, entry]) => <option key={id} value={id}>{entry.name}</option>)}
                </select>
                <select value={days} onChange={(event) => setDays(Number(event.target.value))} aria-label="Period" className={input}>
                    {PERIODS.map((period) => <option key={period.days} value={period.days}>{period.name}</option>)}
                </select>
            </div>
            {!data ? <LoadState failed={failed} onRetry={() => void reload()} /> : rows.length === 0 ? (
                <p className="panel px-4 py-12 text-center text-sm text-[#5b6472]">{area || search ? 'Nothing matches.' : 'Nothing yet. Payments, cancellations and changes appear here from now on.'}</p>
            ) : (
                <>
                    {[...byDay].map(([day, entries]) => (
                        <section key={day} className="mb-4">
                            <h2 className="mb-2 text-sm font-semibold text-[#5b6472]">{day}</h2>
                            <ul className="panel divide-y divide-[#e5e8ec]">
                                {entries.map((row) => (
                                    <li key={row.id} className="flex gap-3 px-4 py-3 text-sm">
                                        <span title={AREAS[row.area]?.name} className="grid h-9 w-9 flex-none place-items-center rounded-lg bg-brand-50 text-brand-700"><Icon name={AREAS[row.area]?.icon ?? 'clock'} /></span>
                                        <div className="min-w-0 flex-1">
                                            <p className="break-words font-medium">{row.summary}</p>
                                            <p className="text-[13px] text-[#5b6472]">{row.userName}{row.branch && `, ${row.branch}`}</p>
                                        </div>
                                        <time dateTime={row.createdAt} className="flex-none text-[13px] text-[#5b6472]">{formatDate(row.createdAt, 'h:mm a')}</time>
                                    </li>
                                ))}
                            </ul>
                        </section>
                    ))}
                    {more && <div className="text-center"><Button size="sm" variant="outline" isLoading={busy} onClick={() => void loadOlder()}>Show older</Button></div>}
                </>
            )}
        </div>
    );
}
