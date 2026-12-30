'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import LoadState from '@/components/operations/LoadState';
import { DataTable, PageHeader, Panel, RowButton, StatCards } from '@/components/operations/ui';
import ActivityList from '@/components/platform/ActivityList';
import { DeleteDialog, DueDateDialog, EmailDialog, PaymentDialog, PlanDialog, ReactivateDialog, SuspendDialog, VoidDialog } from '@/components/platform/CafeDialogs';
import { BillingBadge, dueText, METHODS, MissingFeatures, UsageList, useFullAccess, usePlatformCan } from '@/components/platform/ui';
import Badge from '@/components/ui/Badge';
import Button from '@/components/ui/Button';
import { errorMessage } from '@/lib/api/operations-service';
import { CafeDetail, platformService, RecordedPayment } from '@/lib/api/platform-service';
import { useLoad } from '@/lib/hooks/use-load';
import { useAuthStore } from '@/lib/store/auth-store';
import { toast } from '@/lib/store/toast-store';
import { formatRs } from '@/lib/utils/currency';
import { formatDate, formatTimeAgo } from '@/lib/utils/format';

const ROLES: Record<string, string> = { ADMIN: 'Owner', MANAGER: 'Manager', EMPLOYEE: 'Staff', SUPER_ADMIN: 'Super admin of this cafe' };
type Dialog = 'pay' | 'due' | 'plan' | 'suspend' | 'reactivate' | 'delete' | { void: RecordedPayment } | { email: CafeDetail['people'][number] } | null;

export default function PlatformCafePage() {
    const { id } = useParams<{ id: string }>();
    const router = useRouter();
    const fullAccess = useFullAccess();
    const canSupport = usePlatformCan('support');
    const canBill = usePlatformCan('billing');
    const canPlan = usePlatformCan('plans');
    const canSuspend = usePlatformCan('cafes');
    const startView = useAuthStore((state) => state.startView);
    const { data, failed, reload } = useLoad(() => Promise.all([platformService.cafe(id), platformService.plans()]), [id]);
    const [dialog, setDialog] = useState<Dialog>(null);
    const [busy, setBusy] = useState('');
    // A new number loads the activity list again after a change.
    const [changes, setChanges] = useState(0);

    if (!data || failed) return <LoadState failed={failed} onRetry={() => void reload()} />;
    const [cafe, plans] = data;
    const close = () => setDialog(null);
    const refresh = async () => {
        await reload();
        setChanges((count) => count + 1);
    };
    const save = async (change: () => Promise<unknown>, done: string) => {
        await change();
        toast.success(done);
        close();
        await refresh();
    };
    /** For buttons without a form. `name` shows which one is working. */
    const run = async (name: string, change: () => Promise<unknown>, done?: string) => {
        setBusy(name);
        try {
            await change();
            if (done) toast.success(done);
            await refresh();
        } catch (error) {
            toast.error(errorMessage(error, 'This did not work'));
        }
        setBusy('');
    };
    const view = () =>
        run('view', async () => {
            const { token, viewSession } = await platformService.startView(cafe.id);
            await startView(token, viewSession);
            router.push('/admin');
        });
    const download = () =>
        run('export', async () => {
            const url = URL.createObjectURL(await platformService.exportCafe(cafe.id));
            const link = document.createElement('a');
            link.href = url;
            link.download = `${cafe.name.replace(/[^\p{L}\p{N}]+/gu, '-') || 'cafe'}-${formatDate(new Date(), 'yyyy-MM-dd')}.json`;
            link.click();
            URL.revokeObjectURL(url);
        });
    const latestPayment = cafe.payments?.find((payment) => !payment.voidedAt);
    const requested = plans.find((plan) => plan.id === cafe.requestedPlanId);
    const props = { cafe, save, onClose: close };

    return (
        <>
            <Link href="/platform/cafes" className="mb-3 inline-block text-sm font-semibold text-brand-600">Back to cafes</Link>
            <PageHeader title={cafe.name} description={`${cafe.owner ? `${cafe.owner.name}, ${cafe.owner.email}. ` : ''}Joined ${formatDate(cafe.createdAt, 'd MMM yyyy')}.`}>
                {canSupport && <Button size="sm" variant="outline" isLoading={busy === 'view'} onClick={() => void view()}>View as cafe</Button>}
                {canBill && cafe.plan && <Button size="sm" onClick={() => setDialog('pay')}>Record payment</Button>}
                {canSuspend && (cafe.suspendedAt
                    ? <Button size="sm" variant="outline" onClick={() => setDialog('reactivate')}>Reactivate</Button>
                    : <Button size="sm" variant="danger" onClick={() => setDialog('suspend')}>Suspend</Button>)}
            </PageHeader>

            {cafe.suspendedAt && (
                <p role="status" className="mb-4 break-words rounded-lg bg-[#fde0e3] p-3 text-sm text-[#9b1c2c]">
                    Suspended on {formatDate(cafe.suspendedAt, 'd MMM yyyy, h:mm a')}: {cafe.suspendReason}
                </p>
            )}
            {requested && (
                <div role="status" className="mb-4 flex flex-wrap items-center gap-3 rounded-lg bg-[#dce9ff] p-3 text-sm text-[#1c4a99]">
                    <p className="min-w-0 flex-1">The owner asked to move to <b>{requested.name}</b>.</p>
                    {canPlan && (
                        <>
                            <Button size="sm" onClick={() => setDialog('plan')}>Change plan</Button>
                            <Button size="sm" variant="outline" isLoading={busy === 'decline'} onClick={() => void run('decline', () => platformService.dismissPlanRequest(cafe.id), 'Request declined')}>Decline</Button>
                        </>
                    )}
                </div>
            )}

            <StatCards
                stats={[
                    { label: 'Paid, 30 days', value: formatRs(cafe.recentSales), icon: 'cash' },
                    { label: 'Paid orders, 30 days', value: cafe.recentOrders, icon: 'orders' },
                    { label: 'Last order', value: cafe.lastOrderAt ? formatTimeAgo(cafe.lastOrderAt) : 'Never', icon: 'clock' },
                ]}
            />

            <div className="grid gap-4 lg:grid-cols-2">
                <Panel title={`Plan: ${cafe.plan?.name ?? 'none'}`} note={cafe.plan ? undefined : 'Without a plan, nothing is limited.'} action={canPlan && <RowButton onClick={() => setDialog('plan')}>Change plan</RowButton>}>
                    <div className="flex items-center justify-between gap-3 border-b border-[#e5e8ec] px-4 py-3 text-sm">
                        <span>Next payment due <BillingBadge billing={cafe.billing} /></span>
                        <span className="text-right font-semibold">
                            {dueText(cafe.billing)}
                            {canBill && cafe.plan && <RowButton onClick={() => setDialog('due')}>Change</RowButton>}
                        </span>
                    </div>
                    <UsageList usage={cafe.usage} plan={cafe.plan} />
                    {cafe.plan && <p className="border-t border-[#e5e8ec] px-4 py-3 text-sm"><MissingFeatures features={cafe.plan.features} /></p>}
                </Panel>
                <Panel title="Plan history">
                    {cafe.subscriptions.length === 0 ? <p className="px-4 py-12 text-center text-sm text-[#5b6472]">No plan so far.</p> : (
                        <ul className="divide-y divide-[#e5e8ec] text-sm">
                            {cafe.subscriptions.map((row) => (
                                <li key={row.id} className="flex items-center justify-between gap-3 px-4 py-3">
                                    <span className="font-semibold">{row.plan.name}</span>
                                    <span className="text-right text-[13px] text-[#5b6472]">
                                        {formatDate(row.startedAt, 'd MMM yyyy')} to {row.cancelledAt ? formatDate(row.cancelledAt, 'd MMM yyyy') : row.status === 'ACTIVE' ? 'now' : row.status.toLowerCase()}
                                    </span>
                                </li>
                            ))}
                        </ul>
                    )}
                </Panel>
            </div>

            <div className="mt-4 space-y-4">
                {cafe.payments && <Panel title="Payments">
                    <DataTable
                        rows={cafe.payments}
                        empty="No payments recorded yet."
                        columns={[
                            { label: 'Received', render: (row) => formatDate(row.paidOn.slice(0, 10) + 'T00:00', 'd MMM yyyy') },
                            { label: 'For', render: (row) => <>{row.planName}, {formatDate(row.periodStart, 'd MMM yyyy')} to {formatDate(row.periodEnd, 'd MMM yyyy')}</> },
                            { label: 'How', render: (row) => <>{METHODS[row.method] ?? row.method}{row.reference && `, ${row.reference}`}<span className="block text-[13px] text-[#5b6472]">{row.recordedBy}{row.note && `: ${row.note}`}</span></> },
                            { label: 'Amount', numeric: true, render: (row) => (row.voidedAt ? <><s>{formatRs(row.amount)}</s><span className="block whitespace-normal text-[13px] text-[#b42336]">Voided: {row.voidReason}</span></> : formatRs(row.amount)) },
                        ]}
                        actions={canBill ? (row) => row.id === latestPayment?.id && <RowButton danger onClick={() => setDialog({ void: row })}>Void</RowButton> : undefined}
                    />
                </Panel>}
                <Panel title="People" note="Signing out takes up to 15 minutes to reach every device.">
                    <DataTable
                        rows={cafe.people}
                        empty="Nobody has an account."
                        columns={[{ label: 'Name', render: (row) => row.name }, { label: 'Email', render: (row) => row.email }, { label: 'Role', render: (row) => <Badge>{ROLES[row.role] ?? row.role}</Badge> }]}
                        actions={canSupport || fullAccess ? (row) => (
                            <>
                                <RowButton disabled={busy !== ''} onClick={() => void run(row.id, () => platformService.sendReset(cafe.id, row.id), `Password link sent to ${row.email}`)}>Send password link</RowButton>
                                {fullAccess && <RowButton onClick={() => setDialog({ email: row })}>Correct email</RowButton>}
                                <RowButton disabled={busy !== ''} onClick={() => void run(row.id, () => platformService.signOut(cafe.id, row.id), `${row.name} is signed out everywhere`)}>Sign out</RowButton>
                            </>
                        ) : undefined}
                    />
                </Panel>
                <Panel title="Branches">
                    <DataTable rows={cafe.branches} empty="No branches yet." columns={[{ label: 'Name', render: (row) => row.name }, { label: 'Location', render: (row) => row.location }]} />
                </Panel>
                <Panel title="Activity" note="What platform admins did to this cafe."><ActivityList key={changes} cafeId={cafe.id} /></Panel>
                {fullAccess && (
                    <Panel title="When a cafe leaves">
                        <div className="flex flex-wrap items-center gap-3 p-4 text-sm">
                            <p className="min-w-60 flex-1">Download everything the cafe entered as one file. Deleting is possible once the cafe is suspended.</p>
                            <Button size="sm" variant="outline" isLoading={busy === 'export'} onClick={() => void download()}>Download data</Button>
                            <Button size="sm" variant="danger" disabled={!cafe.suspendedAt} onClick={() => setDialog('delete')}>Delete cafe</Button>
                        </div>
                    </Panel>
                )}
            </div>

            {dialog === 'pay' && <PaymentDialog {...props} />}
            {dialog === 'due' && <DueDateDialog {...props} />}
            {dialog === 'plan' && <PlanDialog {...props} plans={plans} />}
            {dialog === 'suspend' && <SuspendDialog {...props} />}
            {dialog === 'reactivate' && <ReactivateDialog {...props} />}
            {dialog === 'delete' && <DeleteDialog cafe={cafe} onClose={close} onDeleted={() => { toast.success(`${cafe.name} was deleted`); router.replace('/platform/cafes'); }} />}
            {dialog && typeof dialog === 'object' && 'void' in dialog && <VoidDialog {...props} payment={dialog.void} />}
            {dialog && typeof dialog === 'object' && 'email' in dialog && <EmailDialog {...props} person={dialog.email} />}
        </>
    );
}
