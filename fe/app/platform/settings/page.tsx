'use client';

import { FormEvent, ReactNode, useState } from 'react';
import LoadState from '@/components/operations/LoadState';
import { DataTable, PageHeader, Panel, RowButton } from '@/components/operations/ui';
import { Field, FormDialog, useFullAccess } from '@/components/platform/ui';
import Badge from '@/components/ui/Badge';
import Button from '@/components/ui/Button';
import Switch from '@/components/ui/Switch';
import { errorMessage } from '@/lib/api/operations-service';
import { Admin, PlatformSettings, platformService } from '@/lib/api/platform-service';
import { useLoad } from '@/lib/hooks/use-load';
import { useAuthStore } from '@/lib/store/auth-store';
import { toast } from '@/lib/store/toast-store';
import { formatTimeAgo } from '@/lib/utils/format';

const DAYS = [
    { key: 'trialDays', label: 'Free trial for new cafes (days)', hint: '0 = new cafes have no due date until you set one.', max: 365 },
    { key: 'reminderDays', label: 'Remind owners this many days before', hint: 'By email, and above their pages. One more email follows if they are late.', max: 60 },
    { key: 'graceDays', label: 'Days to pay after the due date', hint: 'After that a cafe is overdue.', max: 90 },
] as const;

function SwitchRow({ title, text, children }: { title: string; text: string; children: ReactNode }) {
    return <div className="flex items-center justify-between gap-4"><div><p className="font-medium">{title}</p><p className="text-[13px] text-[#5b6472]">{text}</p></div>{children}</div>;
}

function Rules({ saved, fullAccess }: { saved: PlatformSettings; fullAccess: boolean }) {
    const [form, setForm] = useState({ ...saved, trialDays: String(saved.trialDays), graceDays: String(saved.graceDays), reminderDays: String(saved.reminderDays), supportContact: saved.supportContact ?? '' });
    const [busy, setBusy] = useState(false);
    const submit = async (event: FormEvent) => {
        event.preventDefault();
        setBusy(true);
        try {
            await platformService.saveSettings(form);
            toast.success('Settings saved');
        } catch (error) {
            toast.error(errorMessage(error, 'The settings could not be saved'));
        }
        setBusy(false);
    };
    return (
        <Panel title="Billing and security">
            <form onSubmit={submit} className="p-4 text-sm">
                <fieldset disabled={!fullAccess} className="space-y-4">
                    <div className="grid gap-4 md:grid-cols-3">
                        {DAYS.map(({ key, ...field }) => <Field key={key} type="number" min={0} step={1} required {...field} value={form[key]} onChange={(event) => setForm({ ...form, [key]: event.target.value })} />)}
                    </div>
                    <Field label="How cafes reach you" maxLength={120} placeholder="Phone, WhatsApp or email" hint="Shown to owners next to billing messages." value={form.supportContact} onChange={(event) => setForm({ ...form, supportContact: event.target.value })} />
                    <SwitchRow title="Suspend overdue cafes automatically" text="Off: overdue cafes are listed in the overview, and you decide. On: also cafes that are overdue already are suspended, within the hour.">
                        <Switch label="Suspend overdue cafes automatically" checked={form.autoSuspend} disabled={!fullAccess} onChange={(autoSuspend) => setForm({ ...form, autoSuspend })} />
                    </SwitchRow>
                    <SwitchRow title="Every platform admin needs two-step sign-in" text="Admins without it must set it up before they can do anything else.">
                        <Switch label="Every platform admin needs two-step sign-in" checked={form.requireTwoFactor} disabled={!fullAccess} onChange={(requireTwoFactor) => setForm({ ...form, requireTwoFactor })} />
                    </SwitchRow>
                    {fullAccess && <Button size="sm" type="submit" isLoading={busy}>Save</Button>}
                </fieldset>
            </form>
        </Panel>
    );
}

function Admins({ fullAccess }: { fullAccess: boolean }) {
    const me = useAuthStore((state) => state.user?.id);
    const { data, failed, reload } = useLoad(() => platformService.admins(), []);
    const [removing, setRemoving] = useState<Admin | null>(null);
    const [changing, setChanging] = useState<Admin | null>(null);
    if (!data) return <LoadState failed={failed} onRetry={() => void reload()} />;
    const next = changing?.role === 'OWNER' ? 'SUPPORT' : 'OWNER';

    return (
        <Panel title="Super admins" note="For safety, new ones are added only on the server, with: pnpm super-admin">
            <DataTable
                rows={data}
                empty=""
                columns={[
                    { label: 'Name', render: (row) => <>{row.name}{row.id === me && ' (you)'}<span className="block text-[13px] font-normal text-[#5b6472]">{row.email}</span></> },
                    { label: 'Access', render: (row) => <Badge variant={row.role === 'OWNER' ? 'info' : 'default'}>{row.role === 'OWNER' ? 'Full' : 'Support'}</Badge> },
                    { label: 'Two-step sign-in', render: (row) => <Badge variant={row.twoFactor ? 'success' : 'warning'}>{row.twoFactor ? 'On' : 'Off'}</Badge> },
                    { label: 'Last signed in', render: (row) => (row.lastSignIn ? formatTimeAgo(row.lastSignIn) : 'Never') },
                ]}
                actions={fullAccess ? (row) => row.id !== me && (
                    <>
                        <RowButton onClick={() => setChanging(row)}>{row.role === 'OWNER' ? 'Limit to support' : 'Give full access'}</RowButton>
                        <RowButton danger onClick={() => setRemoving(row)}>Remove</RowButton>
                    </>
                ) : undefined}
            />
            {changing && (
                <FormDialog title={next === 'OWNER' ? `Give ${changing.name} full access?` : `Limit ${changing.name} to support?`} action={next === 'OWNER' ? 'Give full access' : 'Limit to support'} onClose={() => setChanging(null)} onSave={async () => { await platformService.setAdminRole(changing.id, next); toast.success('Access changed'); setChanging(null); await reload(); }}>
                    <p>{next === 'OWNER' ? 'They can change money, plans and access, and suspend or delete cafes.' : 'They can still look at cafes, send password links and sign people out, but not change money, plans or access, or suspend and delete cafes.'}</p>
                </FormDialog>
            )}
            {removing && (
                <FormDialog title={`Remove ${removing.name}?`} action="Remove" danger cancel="Keep them" onClose={() => setRemoving(null)} onSave={async () => { await platformService.removeAdmin(removing.id); toast.success(`${removing.name} was removed`); setRemoving(null); await reload(); }}>
                    <p>They cannot sign in any more, and lose access to every cafe at once. What they did stays in the activity log.</p>
                </FormDialog>
            )}
        </Panel>
    );
}

export default function PlatformSettingsPage() {
    const fullAccess = useFullAccess();
    const { data, failed, reload } = useLoad(() => platformService.settings(), []);
    return (
        <div className="space-y-4">
            <PageHeader title="Settings" description="Rules for every cafe, and who may manage them." />
            {!data ? <LoadState failed={failed} onRetry={() => void reload()} /> : <Rules saved={data} fullAccess={fullAccess} />}
            <Admins fullAccess={fullAccess} />
        </div>
    );
}
