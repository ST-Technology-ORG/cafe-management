'use client';

import { useState } from 'react';
import LoadState from '@/components/operations/LoadState';
import { DataTable, PageHeader, RowButton } from '@/components/operations/ui';
import { Choice, control, Field, FormDialog, usePlatformCan } from '@/components/platform/ui';
import Badge from '@/components/ui/Badge';
import Button from '@/components/ui/Button';
import { errorMessage } from '@/lib/api/operations-service';
import { Announcement, platformService } from '@/lib/api/platform-service';
import { useLoad } from '@/lib/hooks/use-load';
import { toast } from '@/lib/store/toast-store';
import { formatDate } from '@/lib/utils/format';

function AnnouncementForm({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
    const [form, setForm] = useState({ message: '', tone: 'INFO', startsAt: '', endsAt: '' });
    const [everyone, setEveryone] = useState(true);
    const [chosen, setChosen] = useState<{ id: string; name: string }[]>([]);
    const [search, setSearch] = useState('');
    const { data } = useLoad(async () => (everyone ? [] : (await platformService.cafes({ search: search.trim() || undefined })).rows), [everyone, search.trim()]);
    const moment = (value: string) => (value ? new Date(value).toISOString() : undefined);
    const toggle = (cafe: { id: string; name: string }) => setChosen(chosen.some((entry) => entry.id === cafe.id) ? chosen.filter((entry) => entry.id !== cafe.id) : [...chosen, { id: cafe.id, name: cafe.name }]);

    return (
        <FormDialog
            title="New announcement"
            action={everyone ? 'Announce to every cafe' : `Announce to ${chosen.length} ${chosen.length === 1 ? 'cafe' : 'cafes'}`}
            disabled={!form.message.trim() || (!everyone && chosen.length === 0)}
            onClose={onClose}
            onSave={async () => {
                await platformService.announce({ ...form, startsAt: moment(form.startsAt), endsAt: moment(form.endsAt), everyone, tenantIds: everyone ? [] : chosen.map((cafe) => cafe.id) });
                toast.success('Announced');
                onSaved();
            }}
        >
            <div>
                <label htmlFor="message" className="mb-1 block font-medium">Message</label>
                <textarea id="message" required maxLength={300} rows={3} value={form.message} onChange={(event) => setForm({ ...form, message: event.target.value })} placeholder="Maintenance tonight from 11 pm to midnight" className="w-full rounded-lg border px-3 py-2 text-sm" />
            </div>
            <Choice label="Kind" value={form.tone} onChange={(tone) => setForm({ ...form, tone })} options={[{ value: 'INFO', label: 'News (blue)' }, { value: 'WARNING', label: 'Warning (yellow)' }]} />
            <Field label="Show from" type="datetime-local" hint="Empty = now." value={form.startsAt} onChange={(event) => setForm({ ...form, startsAt: event.target.value })} />
            <Field label="Show until" type="datetime-local" hint="Empty = until you end it." value={form.endsAt} onChange={(event) => setForm({ ...form, endsAt: event.target.value })} />
            <Choice label="Who sees it" value={everyone ? 'all' : 'some'} onChange={(value) => setEveryone(value === 'all')} options={[{ value: 'all', label: 'Every cafe' }, { value: 'some', label: 'Only some cafes' }]} />
            {!everyone && (
                <div>
                    <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} onKeyDown={(event) => event.key === 'Enter' && event.preventDefault()} placeholder="Search cafes" aria-label="Search cafes" className={control} />
                    <ul className="mt-2 max-h-44 overflow-y-auto rounded-lg border border-[#e5e8ec]">
                        {[...chosen, ...(data ?? []).filter((cafe) => !chosen.some((entry) => entry.id === cafe.id))].map((cafe) => (
                            <li key={cafe.id}><label className="flex items-center gap-2 px-3 py-2 hover:bg-[#f5f7f9]"><input type="checkbox" checked={chosen.some((entry) => entry.id === cafe.id)} onChange={() => toggle(cafe)} /> {cafe.name}</label></li>
                        ))}
                    </ul>
                </div>
            )}
        </FormDialog>
    );
}

const stateOf = (row: Announcement) => (row.endsAt && new Date(row.endsAt) <= new Date() ? 'Over' : new Date(row.startsAt) > new Date() ? 'Planned' : 'Showing');

export default function PlatformAnnouncementsPage() {
    const canChange = usePlatformCan('announcements');
    const { data, failed, reload } = useLoad(() => platformService.announcements(), []);
    const [adding, setAdding] = useState(false);
    const end = async (id: string) => {
        try {
            await platformService.endAnnouncement(id);
            toast.success('The announcement is over');
        } catch (error) {
            toast.error(errorMessage(error, 'This did not work'));
        }
        await reload();
    };

    return (
        <>
            <PageHeader title="Announcements" description="A message above the pages of every cafe, or only some. It appears within 5 minutes.">
                {canChange && <Button size="sm" onClick={() => setAdding(true)}>New announcement</Button>}
            </PageHeader>
            {!data ? <LoadState failed={failed} onRetry={() => void reload()} /> : (
                <div className="panel">
                    <DataTable
                        rows={data}
                        empty="No announcements yet."
                        columns={[
                            { label: 'Message', render: (row) => <span className="break-words">{row.message}</span> },
                            { label: 'State', render: (row) => <Badge variant={stateOf(row) === 'Showing' ? 'success' : 'default'}>{stateOf(row)}</Badge> },
                            { label: 'Who sees it', render: (row) => (row.everyone ? 'Every cafe' : row.cafes.join(', ')) },
                            { label: 'When', render: (row) => <>{formatDate(row.startsAt, 'd MMM, h:mm a')} to {row.endsAt ? formatDate(row.endsAt, 'd MMM, h:mm a') : 'you end it'}</> },
                        ]}
                        actions={canChange ? (row) => stateOf(row) !== 'Over' && <RowButton danger onClick={() => void end(row.id)}>End now</RowButton> : undefined}
                    />
                </div>
            )}
            {adding && <AnnouncementForm onClose={() => setAdding(false)} onSaved={() => { setAdding(false); void reload(); }} />}
        </>
    );
}
