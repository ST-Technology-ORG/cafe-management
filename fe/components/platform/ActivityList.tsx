'use client';

import { useState } from 'react';
import Link from 'next/link';
import LoadState from '@/components/operations/LoadState';
import Icon, { IconName } from '@/components/shell/Icon';
import Button from '@/components/ui/Button';
import { errorMessage } from '@/lib/api/operations-service';
import { PlatformActivity, platformService } from '@/lib/api/platform-service';
import { useLoad } from '@/lib/hooks/use-load';
import { toast } from '@/lib/store/toast-store';
import { formatDate } from '@/lib/utils/format';

const ICONS: Record<string, IconName> = { suspend: 'close', reactivate: 'check', plan: 'card', admin: 'users', payment: 'cash', billing: 'calendar', support: 'users', view: 'search', cafe: 'shop', announcement: 'bell', settings: 'gear', export: 'box', delete: 'close' };

/** What platform admins did, newest first; with a cafe, only what was done to that one. */
export default function ActivityList({ cafeId }: { cafeId?: string }) {
    const { data, failed, reload } = useLoad(() => platformService.activity({ cafeId }), [cafeId]);
    const [older, setOlder] = useState<{ rows: PlatformActivity[]; page: number; more: boolean }>({ rows: [], page: 1, more: true });
    const [busy, setBusy] = useState(false);

    if (!data) return <LoadState failed={failed} onRetry={() => void reload()} />;
    const rows = [...data.rows, ...older.rows].filter((row, index, all) => all.findIndex((other) => other.id === row.id) === index);
    if (rows.length === 0) return <p className="px-4 py-12 text-center text-sm text-[#5b6472]">Nothing yet. What platform admins do appears here.</p>;

    const loadOlder = async () => {
        setBusy(true);
        try {
            const next = await platformService.activity({ cafeId, page: older.page + 1 });
            setOlder({ page: older.page + 1, more: next.more, rows: [...older.rows, ...next.rows] });
        } catch (error) {
            toast.error(errorMessage(error, 'Older activity could not be loaded'));
        }
        setBusy(false);
    };

    return (
        <>
            <ul className="divide-y divide-[#e5e8ec]">
                {rows.map((row) => (
                    <li key={row.id} className="flex gap-3 px-4 py-3 text-sm">
                        <span className="grid h-9 w-9 flex-none place-items-center rounded-lg bg-brand-50 text-brand-700"><Icon name={ICONS[row.action] ?? 'clock'} /></span>
                        <div className="min-w-0 flex-1">
                            <p className="break-words font-medium">{row.summary}</p>
                            <p className="text-[13px] text-[#5b6472]">
                                {row.userName}, <time dateTime={row.createdAt}>{formatDate(row.createdAt, 'd MMM yyyy, h:mm a')}</time>
                            </p>
                        </div>
                        {!cafeId && row.tenantId && row.action !== 'delete' && <Link href={`/platform/cafes/${row.tenantId}`} className="flex-none self-center text-[13px] font-semibold text-brand-600">Open cafe</Link>}
                    </li>
                ))}
            </ul>
            {data.more && older.more && <div className="p-3 text-center"><Button size="sm" variant="outline" isLoading={busy} onClick={() => void loadOlder()}>Show older</Button></div>}
        </>
    );
}
