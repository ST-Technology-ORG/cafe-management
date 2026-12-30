'use client';

import { useState } from 'react';
import LoadState from '@/components/operations/LoadState';
import { DataTable, PageHeader, RowButton } from '@/components/operations/ui';
import SetupLink from '@/components/platform/SetupLink';
import { Field, FormDialog, useFullAccess } from '@/components/platform/ui';
import Badge from '@/components/ui/Badge';
import Button from '@/components/ui/Button';
import { Access, Admin, PlatformPermission, platformService, Proof } from '@/lib/api/platform-service';
import { useLoad } from '@/lib/hooks/use-load';
import { useAuthStore } from '@/lib/store/auth-store';
import { toast } from '@/lib/store/toast-store';
import { formatTimeAgo } from '@/lib/utils/format';

const RIGHTS: { key: PlatformPermission; name: string; text: string }[] = [
    { key: 'support', name: 'Support', text: 'View a cafe read-only, send password links and sign people out' },
    { key: 'billing', name: 'Payments', text: 'See income, record and void payments, change due dates' },
    { key: 'plans', name: 'Plans', text: "Create and edit plans, and change a cafe's plan" },
    { key: 'cafes', name: 'Cafes', text: 'Add, suspend and reactivate cafes' },
    { key: 'announcements', name: 'Announcements', text: 'Post messages to cafes' },
];

function AccessFields({ access, onChange }: { access: Access; onChange: (access: Access) => void }) {
    const toggle = (key: PlatformPermission) =>
        onChange({ ...access, permissions: access.permissions.includes(key) ? access.permissions.filter((entry) => entry !== key) : [...access.permissions, key] });
    const box = 'flex cursor-pointer gap-3 rounded-lg border border-[#d5dae1] p-3';
    return (
        <>
            <fieldset className="space-y-2">
                <legend className="mb-2 font-medium">Who is this?</legend>
                <label className={box}>
                    <input type="radio" name="role" checked={access.role === 'SUPPORT'} onChange={() => onChange({ ...access, role: 'SUPPORT' })} />
                    <span><b className="block">Staff</b>Can look at every cafe, and do only what you tick below</span>
                </label>
                <label className={box}>
                    <input type="radio" name="role" checked={access.role === 'OWNER'} onChange={() => onChange({ ...access, role: 'OWNER' })} />
                    <span><b className="block">Super admin</b>Can do everything you can, also remove you and delete cafes</span>
                </label>
            </fieldset>
            {access.role === 'SUPPORT' && (
                <fieldset className="space-y-3">
                    <legend className="mb-2 font-medium">What may they do?</legend>
                    {RIGHTS.map(({ key, name, text }) => (
                        <label key={key} className="flex cursor-pointer gap-3">
                            <input type="checkbox" checked={access.permissions.includes(key)} onChange={() => toggle(key)} />
                            <span><b className="block font-semibold">{name}</b><span className="text-[#5b6472]">{text}</span></span>
                        </label>
                    ))}
                </fieldset>
            )}
        </>
    );
}

function ProofFields({ proof, onChange }: { proof: Proof; onChange: (proof: Proof) => void }) {
    const twoFactor = useAuthStore((state) => state.user?.twoFactor);
    return (
        <>
            <Field label="Your own password, to confirm it is you" type="password" autoComplete="current-password" required value={proof.password} onChange={(event) => onChange({ ...proof, password: event.target.value })} />
            {twoFactor && <Field label="Code from your authenticator app" autoComplete="one-time-code" required value={proof.code} onChange={(event) => onChange({ ...proof, code: event.target.value })} />}
        </>
    );
}

function AddPerson({ onClose }: { onClose: () => void }) {
    const [name, setName] = useState('');
    const [email, setEmail] = useState('');
    const [access, setAccess] = useState<Access>({ role: 'SUPPORT', permissions: ['support'] });
    const [proof, setProof] = useState<Proof>({ password: '', code: '' });
    const [made, setMade] = useState<{ setupLink: string; emailed: boolean } | null>(null);
    if (made) return <SetupLink title={`${name} was added`} email={email} {...made} onClose={onClose} />;
    return (
        <FormDialog title="Add a person" action="Add person" onClose={onClose} onSave={async () => setMade(await platformService.inviteAdmin({ name, email, ...access, ...proof }))}>
            <Field label="Name" required maxLength={80} value={name} onChange={(event) => setName(event.target.value)} />
            <Field label="Email" type="email" required maxLength={200} hint="It cannot be one that already has a cafe account." value={email} onChange={(event) => setEmail(event.target.value)} />
            <AccessFields access={access} onChange={setAccess} />
            <ProofFields proof={proof} onChange={setProof} />
        </FormDialog>
    );
}

function ChangeAccess({ person, onClose, onSaved }: { person: Admin; onClose: () => void; onSaved: () => void }) {
    const [access, setAccess] = useState<Access>({ role: person.role, permissions: person.permissions });
    const [proof, setProof] = useState<Proof>({ password: '', code: '' });
    const becomesOwner = access.role === 'OWNER' && person.role !== 'OWNER';
    return (
        <FormDialog title={`Access of ${person.name}`} action="Save" disabled={access.role === 'OWNER' && !becomesOwner} onClose={onClose} onSave={async () => { await platformService.setAdminAccess(person.id, { ...access, ...(becomesOwner && proof) }); toast.success('Access changed'); onSaved(); }}>
            <AccessFields access={access} onChange={setAccess} />
            {becomesOwner && <ProofFields proof={proof} onChange={setProof} />}
        </FormDialog>
    );
}

export default function PlatformTeamPage() {
    const fullAccess = useFullAccess();
    const me = useAuthStore((state) => state.user?.id);
    const { data, failed, reload } = useLoad(() => platformService.admins(), []);
    const [adding, setAdding] = useState(false);
    const [changing, setChanging] = useState<Admin | null>(null);
    const [removing, setRemoving] = useState<Admin | null>(null);
    const rightsOf = (row: Admin) => (row.role === 'OWNER' ? 'Everything' : RIGHTS.filter(({ key }) => row.permissions.includes(key)).map(({ name }) => name).join(', ') || 'Only look');

    return (
        <>
            <PageHeader title="Team" description="The people who manage the platform, and what each of them may do.">
                {fullAccess && <Button size="sm" onClick={() => setAdding(true)}>Add a person</Button>}
            </PageHeader>
            {!data ? <LoadState failed={failed} onRetry={() => void reload()} /> : (
                <div className="panel">
                    <DataTable
                        rows={data}
                        empty=""
                        columns={[
                            { label: 'Name', render: (row) => <>{row.name}{row.id === me && ' (you)'}<span className="block text-[13px] font-normal text-[#5b6472]">{row.email}</span></> },
                            { label: 'Role', render: (row) => <Badge variant={row.role === 'OWNER' ? 'info' : 'default'}>{row.role === 'OWNER' ? 'Super admin' : 'Staff'}</Badge> },
                            { label: 'May do', render: rightsOf },
                            { label: 'Two-step sign-in', render: (row) => <Badge variant={row.twoFactor ? 'success' : 'warning'}>{row.twoFactor ? 'On' : 'Off'}</Badge> },
                            { label: 'Last signed in', render: (row) => (row.lastSignIn ? formatTimeAgo(row.lastSignIn) : 'Never') },
                        ]}
                        actions={fullAccess ? (row) => row.id !== me && (
                            <>
                                <RowButton onClick={() => setChanging(row)}>Change access</RowButton>
                                <RowButton danger onClick={() => setRemoving(row)}>Remove</RowButton>
                            </>
                        ) : undefined}
                    />
                </div>
            )}
            {adding && <AddPerson onClose={() => { setAdding(false); void reload(); }} />}
            {changing && <ChangeAccess person={changing} onClose={() => setChanging(null)} onSaved={() => { setChanging(null); void reload(); }} />}
            {removing && (
                <FormDialog title={`Remove ${removing.name}?`} action="Remove" danger cancel="Keep them" onClose={() => setRemoving(null)} onSave={async () => { await platformService.removeAdmin(removing.id); toast.success(`${removing.name} was removed`); setRemoving(null); await reload(); }}>
                    <p>They cannot sign in any more, and lose access to every cafe at once. What they did stays in the activity log. You can add them again later with the same email.</p>
                </FormDialog>
            )}
        </>
    );
}
