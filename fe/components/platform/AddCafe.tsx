'use client';

import { useState } from 'react';
import Link from 'next/link';
import { platformService } from '@/lib/api/platform-service';
import { useLoad } from '@/lib/hooks/use-load';
import SetupLink from './SetupLink';
import { Choice, dayFromNow, Field, FormDialog } from './ui';

export default function AddCafe({ onClose }: { onClose: () => void }) {
    const { data: plans } = useLoad(async () => (await platformService.plans()).filter((plan) => plan.isActive), []);
    const [form, setForm] = useState({ cafeName: '', ownerName: '', email: '', planId: '', dueDate: dayFromNow(14) });
    const [made, setMade] = useState<{ id: string; setupLink: string; emailed: boolean } | null>(null);
    const planId = form.planId || plans?.[0]?.id || '';
    const text = (key: 'cafeName' | 'ownerName' | 'email' | 'dueDate') => ({ value: form[key], onChange: (event: { target: { value: string } }) => setForm({ ...form, [key]: event.target.value }) });

    if (made) {
        return (
            <SetupLink title={`${form.cafeName} is ready`} email={form.email} setupLink={made.setupLink} emailed={made.emailed} onClose={onClose}>
                <Link href={`/platform/cafes/${made.id}`} className="mr-auto text-sm font-semibold text-brand-600">Open the cafe</Link>
            </SetupLink>
        );
    }
    return (
        <FormDialog title="Add a cafe" action="Add cafe" disabled={!planId} onClose={onClose} onSave={async () => setMade(await platformService.createCafe({ ...form, planId }))}>
            <Field label="Cafe name" required maxLength={80} {...text('cafeName')} />
            <Field label="Owner's name" required maxLength={80} {...text('ownerName')} />
            <Field label="Owner's email" type="email" required maxLength={200} {...text('email')} />
            <Choice label="Plan" value={planId} onChange={(value) => setForm({ ...form, planId: value })} options={(plans ?? []).map((plan) => ({ value: plan.id, label: plan.name }))} />
            <Field label="Free until" type="date" min={dayFromNow(1)} hint="The first payment is due on this day. Leave it empty for no due date." {...text('dueDate')} />
        </FormDialog>
    );
}
