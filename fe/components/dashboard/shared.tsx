import { hourLabel, openHours, SalesChart } from '@/components/operations/charts';
import { Panel, Stat } from '@/components/operations/ui';
import { Dashboard } from '@/lib/api/report-service';
import { OrderStatus, OrderType } from '@/lib/types';
import { ORDER_TYPE_LABELS } from '@/lib/utils/order-helpers';
import Link from 'next/link';

export const people = (count: number) => `${count.toLocaleString('en-IN')} ${count === 1 ? 'guest' : 'guests'}`;
export const orders = (count: number) => `${count.toLocaleString('en-IN')} ${count === 1 ? 'order' : 'orders'}`;

/** "+12.0% vs previous 7 days" */
export const change = (now: number, before: number, days: number): Pick<Stat, 'note' | 'tone'> => {
    const against = days === 1 ? 'the day before' : `previous ${days} days`;
    if (before <= 0) return { note: `Nothing ${days === 1 ? 'the day before' : 'before'} to compare` };
    const percent = ((now - before) / before) * 100;
    return { note: `${percent >= 0 ? '+' : ''}${percent.toFixed(1)}% vs ${against}`, tone: percent >= 0 ? 'up' : 'down' };
};

/** Says when some dine-in orders have no guest number, so the total is not taken for everybody. */
export const guestNote = ({ counted, dineInOrders }: Dashboard['guests']) =>
    dineInOrders === 0 ? 'No dine-in orders' : counted === dineInOrders ? 'From every dine-in order' : `From ${counted} of ${dineInOrders} dine-in orders`;

const TYPE_COLORS: Record<OrderType, string> = {
    [OrderType.DINE_IN]: '#1e8ed6',
    [OrderType.DELIVERY]: '#d97706',
    [OrderType.TAKEAWAY]: '#7c3aed',
};
export const typeRows = (data: Dashboard) =>
    data.byType.map((row) => ({ id: row.type, name: ORDER_TYPE_LABELS[row.type], note: orders(row.orders), value: row.sales, color: TYPE_COLORS[row.type] }));

/** By day, or by hour when only one day is chosen. */
export function SalesOverTime({ data }: { data: Dashboard }) {
    return data.byDay.length > 1 ? <SalesChart key="days" points={data.byDay} /> : <BusyHours data={data} start="sales" />;
}
export function BusyHours({ data, start }: { data: Dashboard; start: 'sales' | 'orders' }) {
    return <SalesChart key="hours" start={start} label={hourLabel} points={openHours(data.byHour, (row) => row.orders > 0).map((row) => ({ date: String(row.hour), sales: row.sales, orders: row.orders }))} />;
}

const LIVE = [
    { status: OrderStatus.PENDING, label: 'New', color: '#e0a100' },
    { status: OrderStatus.PREPARING, label: 'Preparing', color: '#3b82f6' },
    { status: OrderStatus.READY, label: 'Ready', color: '#16a34a' },
    { status: OrderStatus.CANCELLATION_PENDING, label: 'Cancel requested', color: '#dc3545' },
];
export const liveTotal = (data: Dashboard) => LIVE.reduce((sum, entry) => sum + (data.live[entry.status] ?? 0), 0);

export function LiveOrders({ data }: { data: Dashboard }) {
    return (
        <Panel title="Live orders" note="Right now" action={<Link href="/admin/orders" className="text-sm font-medium text-brand-600">Manage</Link>}>
            <div className="grid grid-cols-2 gap-2.5 p-4">
                {LIVE.map((entry) => (
                    <div key={entry.status} className="rounded-lg bg-[#f5f7f9] p-3">
                        <p className="flex items-center gap-2 text-[13px]"><span className="h-2.5 w-2.5 flex-none rounded-sm" style={{ background: entry.color }} />{entry.label}</p>
                        <p className="text-xl font-bold">{data.live[entry.status] ?? 0}</p>
                    </div>
                ))}
            </div>
        </Panel>
    );
}
