'use client';

import { FormEvent, ReactNode, useState } from 'react';
import LoadState from '@/components/operations/LoadState';
import { PageHeader, Panel } from '@/components/operations/ui';
import { Field, useFullAccess } from '@/components/platform/ui';
import Button from '@/components/ui/Button';
import Switch from '@/components/ui/Switch';
import { errorMessage } from '@/lib/api/operations-service';
import { PlatformSettings, platformService } from '@/lib/api/platform-service';
import { useLoad } from '@/lib/hooks/use-load';
import { toast } from '@/lib/store/toast-store';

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

export default function PlatformSettingsPage() {
    const fullAccess = useFullAccess();
    const { data, failed, reload } = useLoad(() => platformService.settings(), []);
    return (
        <div className="space-y-4">
            <PageHeader title="Settings" description="Rules for every cafe and for the platform team." />
            {!data ? <LoadState failed={failed} onRetry={() => void reload()} /> : <Rules saved={data} fullAccess={fullAccess} />}
        </div>
    );
}
