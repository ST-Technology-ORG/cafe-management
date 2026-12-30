'use client';

import { FormEvent, useState } from 'react';
import Image from 'next/image';
import LoadState from '@/components/operations/LoadState';
import { PageHeader } from '@/components/operations/ui';
import Button from '@/components/ui/Button';
import { errorMessage } from '@/lib/api/operations-service';
import { platformService } from '@/lib/api/platform-service';
import { useLoad } from '@/lib/hooks/use-load';
import { useAuthStore } from '@/lib/store/auth-store';
import { toast } from '@/lib/store/toast-store';
import { AuthResponse } from '@/lib/types';
import { copy, Field, FormDialog } from './ui';

/** The signed-in admin's own two-step sign-in. */
export default function TwoFactor() {
    const { user, setAuth, refreshUser } = useAuthStore();
    const { data, failed, reload } = useLoad(() => platformService.security(), []);
    const [password, setPassword] = useState('');
    const [code, setCode] = useState('');
    const [setup, setSetup] = useState<{ secret: string; qr: string } | null>(null);
    const [codes, setCodes] = useState<string[]>([]);
    // Kept until the recovery codes were seen, because using it moves on from this page.
    const [session, setSession] = useState<AuthResponse | null>(null);
    const [dialog, setDialog] = useState<'off' | 'codes' | null>(null);
    const [busy, setBusy] = useState(false);

    const step = (action: () => Promise<void>) => async (event: FormEvent) => {
        event.preventDefault();
        setBusy(true);
        try {
            await action();
        } catch (error) {
            toast.error(errorMessage(error, 'This could not be saved'));
        }
        setCode('');
        setBusy(false);
    };
    const open = (which: 'off' | 'codes') => {
        setPassword('');
        setCode('');
        setDialog(which);
    };

    if (!data) return <LoadState failed={failed} onRetry={() => void reload()} />;

    if (codes.length > 0) {
        return (
            <div className="panel max-w-xl p-5">
                <h1 className="text-xl font-bold">Save your recovery codes</h1>
                <p className="mt-1 text-sm">Each one signs you in once if you lose your phone. They are not shown again, so keep them somewhere safe that is not your phone.</p>
                <ul className="my-4 grid grid-cols-2 gap-2 rounded-lg bg-[#f5f7f9] p-4 font-mono text-sm">{codes.map((entry) => <li key={entry}>{entry}</li>)}</ul>
                <div className="flex gap-3">
                    <Button size="sm" variant="outline" onClick={() => void copy(codes.join('\n'))}>Copy</Button>
                    <Button
                        size="sm"
                        onClick={() => {
                            if (session) setAuth(session.user, session.accessToken, session.refreshToken);
                            setSession(null);
                            setCodes([]);
                            void reload();
                        }}
                    >
                        I saved them
                    </Button>
                </div>
            </div>
        );
    }

    return (
        <div className="max-w-xl">
            <PageHeader title="Two-step sign-in" description={user?.mustSetUpTwoFactor ? 'Every platform admin needs this. Set it up to continue.' : 'A code from your phone as well as your password.'} />
            <div className="panel p-5 text-sm">
                {data.enabled ? (
                    <>
                        <p className="font-semibold text-[#15703f]">It is on.</p>
                        <p className={`mt-1 ${data.recoveryCodesLeft < 3 ? 'text-[#b42336]' : ''}`}>{data.recoveryCodesLeft} recovery codes left.</p>
                        <div className="mt-4 flex flex-wrap gap-3">
                            <Button size="sm" variant="outline" onClick={() => open('codes')}>Make new recovery codes</Button>
                            <Button size="sm" variant="outline" onClick={() => open('off')}>Turn off</Button>
                        </div>
                    </>
                ) : setup ? (
                    <form
                        onSubmit={step(async () => {
                            const { recoveryCodes, ...next } = await platformService.enableTwoFactor(code);
                            // The old session ended on the server, so requests need the new tokens at once.
                            localStorage.setItem('access_token', next.accessToken);
                            localStorage.setItem('refresh_token', next.refreshToken);
                            setSession(next);
                            setSetup(null);
                            setCodes(recoveryCodes);
                        })}
                        className="space-y-4"
                    >
                        <p>1. Scan this with an authenticator app, such as Google Authenticator or Microsoft Authenticator.</p>
                        <Image src={setup.qr} alt="QR code for your authenticator app" width={200} height={200} unoptimized />
                        <p>Cannot scan it? Type this key into the app: <button type="button" onClick={() => void copy(setup.secret)} title="Copy" className="break-all font-mono font-semibold text-brand-600">{setup.secret}</button></p>
                        <Field label="2. Type the 6 digits it shows" value={code} onChange={(event) => setCode(event.target.value)} inputMode="numeric" autoComplete="one-time-code" maxLength={7} required />
                        <Button size="sm" type="submit" isLoading={busy}>Turn on</Button>
                    </form>
                ) : (
                    <form onSubmit={step(async () => { setSetup(await platformService.setupTwoFactor(password)); setPassword(''); })} className="space-y-4">
                        <p>If someone learns your password, they still cannot sign in without your phone.</p>
                        <Field label="Your password" type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} required />
                        <Button size="sm" type="submit" isLoading={busy}>Set up</Button>
                    </form>
                )}
            </div>

            {dialog === 'codes' && (
                <FormDialog title="Make new recovery codes" action="Make new codes" onClose={() => setDialog(null)} onSave={async () => { setCodes((await platformService.renewRecoveryCodes(code)).recoveryCodes); setDialog(null); }}>
                    <p>The old ones stop working.</p>
                    <Field label="Code from your authenticator app" value={code} onChange={(event) => setCode(event.target.value)} inputMode="numeric" autoComplete="one-time-code" required />
                </FormDialog>
            )}
            {dialog === 'off' && (
                <FormDialog title="Turn off two-step sign-in?" action="Turn off" danger cancel="Keep it on" onClose={() => setDialog(null)} onSave={async () => { await platformService.disableTwoFactor(password, code); setDialog(null); await Promise.all([reload(), refreshUser()]); }}>
                    <Field label="Your password" type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} required />
                    <Field label="Code from your app, or a recovery code" value={code} onChange={(event) => setCode(event.target.value)} autoComplete="one-time-code" required />
                </FormDialog>
            )}
        </div>
    );
}
