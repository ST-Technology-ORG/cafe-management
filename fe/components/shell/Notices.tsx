'use client';

import { useState } from 'react';
import Link from 'next/link';
import { platformService } from '@/lib/api/platform-service';
import { useLoad } from '@/lib/hooks/use-load';
import { User } from '@/lib/types';
import { cn } from '@/lib/utils/cn';
import { formatDate } from '@/lib/utils/format';
import Icon from './Icon';

const HIDDEN = 'hidden_announcements';
const readHidden = (): string[] => {
    try {
        return JSON.parse(localStorage.getItem(HIDDEN) || '[]');
    } catch {
        return [];
    }
};
const bar = 'flex items-center gap-3 px-4 py-2.5 text-sm lg:px-6';

/** The bars above a cafe's pages: an ending plan, announcements, and that support is only looking. */
export default function Notices({ user, onStopView }: { user: User; onStopView: () => void }) {
    const { data } = useLoad(() => platformService.notices(), [user.tenantId], 5 * 60_000);
    const [hidden, setHidden] = useState(readHidden);
    const hide = (id: string) => {
        // Only the latest are kept, so the list does not grow for ever.
        const next = [...hidden, id].slice(-50);
        setHidden(next);
        try {
            localStorage.setItem(HIDDEN, JSON.stringify(next));
        } catch {
            // Then it comes back on the next visit.
        }
    };
    const billing = data?.billing;
    const what = billing?.isTrial ? 'free trial' : 'plan';

    return (
        <div className="print-hide">
            {user.viewing && (
                <div role="status" className={cn(bar, 'bg-[#111727] text-white')}>
                    <p className="min-w-0 flex-1">You are looking at <b>{user.cafeName}</b>. Nothing can be changed.</p>
                    <button type="button" onClick={onStopView} className="min-h-9 flex-none rounded-lg bg-white px-3 font-semibold text-[#111727]">Back to platform</button>
                </div>
            )}
            {billing?.dueAt && billing.days !== null && (
                <div role="status" className={cn(bar, billing.days > 0 ? 'bg-[#fff0c2] text-[#6e4a00]' : 'bg-[#fde0e3] text-[#9b1c2c]')}>
                    <p className="min-w-0 flex-1">
                        {billing.days > 0 ? `Your ${what} ends on ${formatDate(billing.dueAt, 'd MMM yyyy')}.` : `Your ${what} ended on ${formatDate(billing.dueAt, 'd MMM yyyy')}. Please pay to keep your cafe open.`}
                        {billing.supportContact && ` Contact: ${billing.supportContact}`}
                    </p>
                    <Link href="/admin/settings/billing" className="flex-none font-semibold underline">Plan and billing</Link>
                </div>
            )}
            {data?.announcements.filter((row) => !hidden.includes(row.id)).map((row) => (
                <div key={row.id} role="status" className={cn(bar, row.tone === 'WARNING' ? 'bg-[#fff0c2] text-[#6e4a00]' : 'bg-[#dce9ff] text-[#1c4a99]')}>
                    <p className="min-w-0 flex-1 break-words">{row.message}</p>
                    <button type="button" onClick={() => hide(row.id)} aria-label="Hide this message" className="grid h-9 w-9 flex-none place-items-center rounded-lg hover:bg-black/5"><Icon name="close" /></button>
                </div>
            ))}
        </div>
    );
}
