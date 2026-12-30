'use client';

import { InputHTMLAttributes, ReactNode, useId, useState } from 'react';
import Badge, { BadgeProps } from '@/components/ui/Badge';
import Button from '@/components/ui/Button';
import Modal from '@/components/ui/Modal';
import { errorMessage } from '@/lib/api/operations-service';
import { Billing, BillingState, PlatformPermission, Usage } from '@/lib/api/platform-service';
import { useAuthStore } from '@/lib/store/auth-store';
import { toast } from '@/lib/store/toast-store';
import { missingFrom } from '@/lib/utils/features';
import { formatDate } from '@/lib/utils/format';

export const control = 'h-10 w-full rounded-lg border px-3 text-sm';

export function Field({ label, hint, ...props }: InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string }) {
    const id = useId();
    return (
        <div>
            <label htmlFor={id} className="mb-1 block text-sm font-medium">{label}</label>
            <input id={id} {...props} className={control} />
            {hint && <p className="mt-1 text-[13px] text-[#5b6472]">{hint}</p>}
        </div>
    );
}

export function Choice({ label, value, onChange, options }: { label: string; value: string; onChange: (value: string) => void; options: { value: string; label: string }[] }) {
    const id = useId();
    return (
        <div>
            <label htmlFor={id} className="mb-1 block text-sm font-medium">{label}</label>
            <select id={id} value={value} onChange={(event) => onChange(event.target.value)} className={control}>
                {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
        </div>
    );
}

/** A form in a window. It stays open with a message if saving fails. Mount it when needed, so it starts empty each time. */
export function FormDialog({ title, action, danger, disabled, cancel = 'Cancel', onClose, onSave, children }: {
    title: string;
    action: string;
    danger?: boolean;
    disabled?: boolean;
    cancel?: string;
    onClose: () => void;
    onSave: () => Promise<unknown>;
    children?: ReactNode;
}) {
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    return (
        <Modal isOpen onClose={onClose} title={title} size="md" theme="light">
            <form
                onSubmit={async (event) => {
                    event.preventDefault();
                    setBusy(true);
                    setError('');
                    try {
                        await onSave();
                    } catch (failure) {
                        setError(errorMessage(failure, 'This could not be saved'));
                    }
                    setBusy(false);
                }}
            >
                <div className="max-h-[60vh] space-y-4 overflow-y-auto p-1 text-sm">{children}</div>
                {error && <p role="alert" className="mt-4 rounded-lg bg-[#fde0e3] p-3 text-sm text-[#9b1c2c]">{error}</p>}
                <div className="mt-6 flex justify-end gap-3">
                    <Button size="sm" variant="outline" type="button" onClick={onClose}>{cancel}</Button>
                    <Button size="sm" variant={danger ? 'danger' : 'primary'} type="submit" isLoading={busy} disabled={disabled}>{action}</Button>
                </div>
            </form>
        </Modal>
    );
}

/** Whether to offer this to the person signed in. The server checks it again. */
export const usePlatformCan = (permission: PlatformPermission) =>
    useAuthStore((state) => state.user?.platformRole === 'OWNER' || Boolean(state.user?.platformPermissions?.includes(permission)));
/** Super admins only: the team, settings, exports and deleting. */
export const useFullAccess = () => useAuthStore((state) => state.user?.platformRole === 'OWNER');

const STATES: Record<BillingState, { name: string; variant: BadgeProps['variant'] }> = {
    NONE: { name: 'No plan', variant: 'default' },
    FREE: { name: 'No due date', variant: 'default' },
    TRIAL: { name: 'Free trial', variant: 'info' },
    PAID: { name: 'Paid', variant: 'success' },
    DUE_SOON: { name: 'Due soon', variant: 'warning' },
    GRACE: { name: 'Late', variant: 'warning' },
    OVERDUE: { name: 'Overdue', variant: 'danger' },
};
export const BillingBadge = ({ billing }: { billing: Billing }) => <Badge variant={STATES[billing.state].variant}>{STATES[billing.state].name}</Badge>;

/** "12 Jan 2027, in 5 days" */
export const dueText = ({ dueAt, days }: Billing) => {
    if (!dueAt || days === null) return 'Never';
    const count = Math.abs(days);
    const when = days === 0 ? 'today' : days > 0 ? `in ${count} ${count === 1 ? 'day' : 'days'}` : `${count} ${count === 1 ? 'day' : 'days'} ago`;
    return `${formatDate(dueAt, 'd MMM yyyy')}, ${when}`;
};

export const METHODS: Record<string, string> = { CASH: 'Cash', BANK: 'Bank transfer', ESEWA: 'eSewa', KHALTI: 'Khalti', FONEPAY: 'Fonepay', OTHER: 'Other' };
export const LIMITS = [
    { name: 'Branches', used: 'branches', limit: 'branchesLimit' },
    { name: 'Staff accounts', used: 'seats', limit: 'seatsLimit' },
    { name: 'Menu items', used: 'menuItems', limit: 'menuItemsLimit' },
] as const;
export const limitText = (plan: { branchesLimit: number | null; seatsLimit: number | null; menuItemsLimit: number | null }) =>
    LIMITS.map(({ name, limit }) => `${name}: ${plan[limit] ?? 'no limit'}`).join(', ');

/** What a plan leaves out, in words; nothing when it has everything. */
export function MissingFeatures({ features }: { features: string[] }) {
    const missing = missingFrom(features);
    return missing.length ? <span className="block text-[#8a5300]">Without: {missing.join(', ')}</span> : <span className="block text-[#15703f]">All features</span>;
}

export function UsageList({ usage, plan }: { usage: Usage; plan: Parameters<typeof limitText>[0] | null }) {
    return (
        <dl className="divide-y divide-[#e5e8ec] text-sm">
            {LIMITS.map(({ name, used, limit }) => {
                const most = plan?.[limit] ?? null;
                return (
                    <div key={name} className="flex justify-between gap-3 px-4 py-3">
                        <dt>{name}</dt>
                        <dd className={`font-semibold tabular-nums ${most !== null && usage[used] > most ? 'text-[#b42336]' : ''}`}>{usage[used]} {most === null ? '(no limit)' : `of ${most}`}</dd>
                    </div>
                );
            })}
        </dl>
    );
}

export const copy = (text: string) =>
    navigator.clipboard.writeText(text).then(() => toast.success('Copied'), () => toast.error('Could not copy. Select the text instead.'));

/** The day after today as 'YYYY-MM-DD', the first one a due date can be. */
export const dayFromNow = (days: number) => {
    const date = new Date();
    date.setDate(date.getDate() + days);
    return formatDate(date, 'yyyy-MM-dd');
};
