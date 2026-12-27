'use client';

import Link from 'next/link';
import { useState } from 'react';
import LoadState from '@/components/operations/LoadState';
import { PageHeader } from '@/components/operations/ui';
import Switch from '@/components/ui/Switch';
import { errorMessage } from '@/lib/api/operations-service';
import { Permission, settingsService, StaffRole } from '@/lib/api/settings-service';
import { useLoad } from '@/lib/hooks/use-load';
import { toast } from '@/lib/store/toast-store';

const GROUPS: { title: string; items: { key: Permission; name: string; hint: string }[] }[] = [
    {
        title: 'Orders and payments',
        items: [
            { key: 'takePayments', name: 'Take payments', hint: 'Mark bills as paid' },
            { key: 'discounts', name: 'Give discounts', hint: 'Take a percentage off a bill' },
            { key: 'cancelOrders', name: 'Cancel orders', hint: 'Cancelling cannot be undone' },
            { key: 'undoPayments', name: 'Undo payments', hint: 'Put a paid bill back to unpaid' },
        ],
    },
    {
        title: 'Running the cafe',
        items: [
            { key: 'menu', name: 'Change the menu', hint: 'Dishes, prices, categories, recipes and offers' },
            { key: 'stock', name: 'Manage stock', hint: 'Stock items, purchases and suppliers' },
            { key: 'loyalty', name: 'Manage stamp cards', hint: 'Rewards, and adding stamps by hand' },
            { key: 'staff', name: 'Manage staff', hint: 'Add, change and remove people' },
            { key: 'printing', name: 'Change bills and printing', hint: 'What is printed, and how' },
        ],
    },
    {
        title: 'Money and reports',
        items: [
            { key: 'reports', name: 'See sales reports', hint: 'Sales reports and customers' },
            { key: 'accounting', name: 'Use accounting', hint: 'Expenses, money owed and financial reports' },
        ],
    },
];
const ROLES: { id: StaffRole; name: string }[] = [{ id: 'MANAGER', name: 'Manager' }, { id: 'EMPLOYEE', name: 'Staff' }];
const GRID = 'grid grid-cols-[minmax(0,1fr)_64px_64px] items-center gap-2 px-4 sm:grid-cols-[minmax(0,1fr)_96px_96px]';

export default function RolesPage() {
    const { data, failed, reload } = useLoad(() => settingsService.roles(), []);
    const [saving, setSaving] = useState('');

    const change = async (role: StaffRole, key: Permission, allowed: boolean) => {
        setSaving(`${role}:${key}`);
        try {
            await settingsService.setPermission(role, key, allowed);
            await reload();
        } catch (error) {
            toast.error(errorMessage(error, 'This could not be saved'));
        }
        setSaving('');
    };

    return (
        <div className="max-w-3xl">
            <PageHeader title="User roles" description="What managers and staff may do. Changes are saved straight away.">
                <Link href="/admin/employees" className="text-sm font-medium text-brand-600">Choose who has which role</Link>
            </PageHeader>
            {!data ? <LoadState failed={failed} onRetry={() => void reload()} /> : (
                <>
                    {GROUPS.map((group) => (
                        <section key={group.title} className="panel mb-4">
                            <header className={`${GRID} min-h-12 border-b border-[#e5e8ec]`}>
                                <h2 className="text-[15px] font-semibold">{group.title}</h2>
                                {ROLES.map((role) => <span key={role.id} className="text-center text-[13px] font-medium text-[#5b6472]">{role.name}</span>)}
                            </header>
                            {group.items.map((item) => (
                                <div key={item.key} className={`${GRID} min-h-16 border-b border-[#e5e8ec] py-2.5 last:border-0`}>
                                    <div>
                                        <p className="text-sm font-medium">{item.name}</p>
                                        <p className="text-[13px] text-[#5b6472]">{item.hint}</p>
                                    </div>
                                    {ROLES.map((role) => (
                                        <span key={role.id} className="grid place-items-center">
                                            {data.permissions.find((entry) => entry.key === item.key)?.roles.includes(role.id)
                                                ? <Switch checked={data.allowed[role.id].includes(item.key)} disabled={saving !== ''} onChange={(allowed) => void change(role.id, item.key, allowed)} label={`${role.name}: ${item.name}`} />
                                                : <span className="text-[13px] text-[#5b6472]">No</span>}
                                        </span>
                                    ))}
                                </div>
                            ))}
                        </section>
                    ))}
                    <p className="text-sm text-[#5b6472]">Owners can always do everything. Branches, roles and the activity log are for owners only.</p>
                </>
            )}
        </div>
    );
}
