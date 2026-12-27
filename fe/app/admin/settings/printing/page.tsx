'use client';

import Link from 'next/link';
import { FormEvent, useState } from 'react';
import LoadState from '@/components/operations/LoadState';
import { PageHeader, Panel, Tabs } from '@/components/operations/ui';
import { Choice, inputClass, SwitchRow, TextInput } from '@/components/settings/fields';
import PrintPreview from '@/components/settings/PrintPreview';
import Button from '@/components/ui/Button';
import { errorMessage } from '@/lib/api/operations-service';
import { PrintSettings, settingsService } from '@/lib/api/settings-service';
import { useLoad } from '@/lib/hooks/use-load';
import { useAuthStore } from '@/lib/store/auth-store';
import { toast } from '@/lib/store/toast-store';

type Tab = 'bill' | 'kitchen' | 'printer';
const COPIES = [1, 2, 3].map((value) => ({ value, label: value }));

export default function PrintingSettingsPage() {
    const branchId = useAuthStore((state) => state.selectedBranchId);
    const branch = useAuthStore((state) => state.user?.branches?.find((entry) => entry.id === state.selectedBranchId));
    const { data, failed, reload } = useLoad(async () => (branchId ? { settings: await settingsService.printing(branchId), now: new Date() } : null), [branchId]);
    return (
        <div>
            <PageHeader title="Bills & printing" description={branch ? `What your bills and kitchen tickets look like at ${branch.name}.` : 'What your bills and kitchen tickets look like.'} />
            {!branchId ? <p className="panel p-10 text-center text-sm text-[#5b6472]">Add a branch first, then set up its bills.</p>
                : data ? <SettingsForm key={branchId} branchId={branchId} saved={data.settings} now={data.now} /> : <LoadState failed={failed} onRetry={() => void reload()} />}
        </div>
    );
}

function SettingsForm({ branchId, saved, now }: { branchId: string; saved: PrintSettings; now: Date }) {
    const isOwner = useAuthStore((state) => state.isAdmin());
    const [tab, setTab] = useState<Tab>('bill');
    const [form, setForm] = useState(saved);
    const [kept, setKept] = useState(saved);
    const [busy, setBusy] = useState(false);
    const set = <K extends keyof PrintSettings>(key: K, value: PrintSettings[K]) => setForm((now) => ({ ...now, [key]: value }));
    const changed = JSON.stringify(form) !== JSON.stringify(kept);

    const save = async (event: FormEvent) => {
        event.preventDefault();
        setBusy(true);
        try {
            const next = await settingsService.savePrinting(branchId, form);
            setForm(next);
            setKept(next);
            toast.success('Saved. The next print uses it.');
        } catch (error) {
            toast.error(errorMessage(error, 'This could not be saved'));
        }
        setBusy(false);
    };

    return (
        <form onSubmit={save}>
            <Tabs label="Printing settings" value={tab} onChange={setTab} tabs={[{ id: 'bill', name: 'Bill', icon: 'orders' }, { id: 'kitchen', name: 'Kitchen ticket', icon: 'flame' }, { id: 'printer', name: 'Printer', icon: 'printer' }]} />
            <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
                <div className="panel p-5">
                    {tab === 'bill' && (
                        <div className="space-y-4">
                            <div className="grid gap-4 sm:grid-cols-2">
                                <TextInput label="Name on the bill" value={form.billName ?? ''} maxLength={60} placeholder={form.usual.billName} onChange={(event) => set('billName', event.target.value)} />
                                <TextInput label="Phone number" type="tel" value={form.billPhone ?? ''} maxLength={40} placeholder="Not shown" onChange={(event) => set('billPhone', event.target.value)} />
                            </div>
                            <TextInput label="Address" value={form.billAddress ?? ''} maxLength={120} placeholder={form.usual.billAddress} onChange={(event) => set('billAddress', event.target.value)} />
                            <label className="block text-sm font-medium">
                                Message at the bottom
                                <textarea value={form.billFooter ?? ''} maxLength={200} rows={2} placeholder={form.usual.billFooter} onChange={(event) => set('billFooter', event.target.value)} className={`${inputClass} mt-1.5 !h-auto py-2.5 font-normal`} />
                            </label>
                            <div>
                                <SwitchRow label="Show the branch logo" hint={form.logoUrl ? 'JPG and PNG logos can be printed.' : 'This branch has no logo yet. Add one in Branches.'} checked={form.billShowLogo} onChange={(value) => set('billShowLogo', value)} />
                                <SwitchRow label="Show the customer's name and phone" checked={form.billShowCustomer} onChange={(value) => set('billShowCustomer', value)} />
                                <SwitchRow label="Show a payment QR" hint="On unpaid bills, when the branch has a payment QR." checked={form.billShowQr} onChange={(value) => set('billShowQr', value)} />
                            </div>
                            {isOwner && <p className="text-[13px] text-[#5b6472]">Your PAN or VAT number is printed too. Change it in <Link href="/admin/accounting/settings" className="font-medium text-brand-600 underline">Accounting Settings</Link>.</p>}
                        </div>
                    )}
                    {tab === 'kitchen' && (
                        <div className="space-y-4">
                            <Choice label="Text size" value={form.kotLargeText ? 'large' : 'normal'} onChange={(value) => set('kotLargeText', value === 'large')} options={[{ value: 'large', label: 'Large' }, { value: 'normal', label: 'Normal' }]} hint="Large is easier to read from the stove. Normal saves paper." />
                            <SwitchRow label="Show the customer's name" checked={form.kotShowCustomer} onChange={(value) => set('kotShowCustomer', value)} />
                        </div>
                    )}
                    {tab === 'printer' && (
                        <div className="space-y-5">
                            <Choice label="Paper width" value={form.paperWidth} onChange={(value) => set('paperWidth', value)} options={[{ value: 80, label: '80 mm' }, { value: 58, label: '58 mm' }]} hint="Written on the paper roll or its box. 80 mm is the usual size." />
                            <div>
                                <SwitchRow label="Print the kitchen ticket when an order is placed" checked={form.kotAutoPrint} onChange={(value) => set('kotAutoPrint', value)} />
                                <SwitchRow label="Print the bill when it is paid" checked={form.billAutoPrint} onChange={(value) => set('billAutoPrint', value)} />
                            </div>
                            <div className="grid gap-5 sm:grid-cols-2">
                                <Choice label="Copies of the kitchen ticket" value={form.kotCopies} onChange={(value) => set('kotCopies', value)} options={COPIES} />
                                <Choice label="Copies of the bill" value={form.billCopies} onChange={(value) => set('billCopies', value)} options={COPIES} />
                            </div>
                            <p className="rounded-lg bg-[#f5f7f9] px-3 py-2.5 text-[13px] text-[#5b6472]">Which printer is used is chosen in the print window of your browser. It remembers the last one, so you pick it once on each device.</p>
                        </div>
                    )}
                    <div className="mt-5 flex items-center justify-end gap-3 border-t border-[#e5e8ec] pt-4">
                        {changed && <span className="text-sm text-[#8a5300]">Not saved yet</span>}
                        <Button type="submit" size="sm" isLoading={busy} disabled={!changed}>Save</Button>
                    </div>
                </div>
                <Panel title="Preview" note={tab === 'kitchen' ? 'Kitchen ticket' : 'Bill'}>
                    <div className="p-3"><PrintPreview kind={tab === 'kitchen' ? 'kitchen' : 'bill'} settings={form} now={now} /></div>
                </Panel>
            </div>
        </form>
    );
}
