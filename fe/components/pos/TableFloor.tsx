'use client';

import Link from 'next/link';
import { useState } from 'react';
import LoadState from '@/components/operations/LoadState';
import CollectPayment from '@/components/payments/CollectPayment';
import CustomQr from '@/components/payments/CustomQr';
import Icon from '@/components/shell/Icon';
import Button from '@/components/ui/Button';
import Modal from '@/components/ui/Modal';
import { orderService } from '@/lib/api/order-service';
import { paymentService } from '@/lib/api/payment-service';
import { tableService } from '@/lib/api/table-service';
import { useCan } from '@/lib/hooks/use-can';
import { useLoad } from '@/lib/hooks/use-load';
import { useAuthStore } from '@/lib/store/auth-store';
import { toast } from '@/lib/store/toast-store';
import { Order, OrderStatus, RestaurantTable } from '@/lib/types';
import { billLines, billTitle, billTotals, groupBills, sittingTime } from '@/lib/utils/bills';
import { cn } from '@/lib/utils/cn';
import { formatRs } from '@/lib/utils/currency';
import { orderNumber } from '@/lib/utils/order-number';

/** Every table with who is sitting there. A table is taken until its food is served and its bill is paid. */
export default function TableFloor({ branchId, usesTables, onOrder }: { branchId: string; usesTables: boolean; onOrder: (table: RestaurantTable | null) => void }) {
    const canPay = useCan('takePayments');
    const canEdit = useAuthStore((state) => state.isAdmin());
    const { data, failed, reload } = useLoad(async () => {
        const [tables, unpaid, active] = await Promise.all([
            tableService.listTables(branchId),
            paymentService.unpaid(branchId),
            orderService.getActiveOrders(branchId),
        ]);
        const all = new Map([...unpaid, ...active].map((order) => [order.id, order]));
        return {
            now: Date.now(),
            tables: tables.filter((table) => table.isActive).sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true })),
            orders: [...all.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
        };
    }, [branchId], 15000);
    const [openId, setOpenId] = useState<string | null>(null);
    const [customQr, setCustomQr] = useState(false);
    const [collecting, setCollecting] = useState<Order | null>(null);

    if (!data) return <LoadState failed={failed} onRetry={() => void reload()} />;

    const at = (table: RestaurantTable) => data.orders.filter((order) => order.tableId === table.id);
    const taken = data.tables.filter((table) => at(table).length > 0).length;
    const open = data.tables.find((table) => table.id === openId);
    const openOrders = open ? at(open) : [];
    // Takeaway, delivery and counter orders have no table to tap, so their bills are listed below.
    const shown = new Set(data.tables.map((table) => table.id));
    const otherBills = groupBills(data.orders.filter((order) => !order.paidAt && !shown.has(order.tableId ?? '')));
    const unpaid = openOrders.filter((order) => !order.paidAt);

    return (
        <div>
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                <p className={cn('flex-wrap gap-x-4 gap-y-1 text-sm text-[#3d4653]', data.tables.length ? 'flex' : 'hidden')}>
                    <span><i className="mr-1.5 inline-block h-3 w-3 rounded-sm border border-[#c9d0d9] bg-white align-[-1px]" />{data.tables.length - taken} free</span>
                    <span><i className="mr-1.5 inline-block h-3 w-3 rounded-sm bg-brand-600 align-[-1px]" />{taken} taken</span>
                    <span><i className="mr-1.5 inline-block h-3 w-3 rounded-sm bg-[#16a34a] align-[-1px]" />food ready</span>
                </p>
                <div className="flex flex-wrap gap-2">
                    <Button size="sm" variant="outline" onClick={() => setCustomQr(true)}>QR for any amount</Button>
                    <Button size="sm" variant="outline" onClick={() => onOrder(null)}><Icon name="bag" />Takeaway or delivery</Button>
                </div>
            </div>
            {failed && <p role="alert" className="mb-4 rounded-lg bg-[#fff0c2] px-4 py-3 text-sm text-[#6e4a00]">Connection lost. The tables may be out of date.</p>}
            {data.tables.length === 0 ? usesTables && (
                <div className="rounded-xl border border-dashed border-[#c9d0d9] px-4 py-14 text-center">
                    <p className="font-semibold">No tables yet</p>
                    <p className="mt-1 text-sm text-[#5b6472]">{canEdit ? <><Link href="/admin/tables" className="font-medium text-brand-600 underline">Add your tables</Link> to see who is sitting where.</> : 'Ask the owner to add tables.'}</p>
                </div>
            ) : (
                <ul className="grid grid-cols-2 gap-x-3 gap-y-5 pt-2 sm:grid-cols-3 xl:grid-cols-4">
                    {data.tables.map((table) => <li key={table.id}><TableCard table={table} orders={at(table)} now={data.now} onClick={() => (at(table).length ? setOpenId(table.id) : onOrder(table))} /></li>)}
                </ul>
            )}

            {(otherBills.length > 0 || !usesTables) && (
                <section className={cn(data.tables.length > 0 && 'mt-10')}>
                    <h2 className="mb-3 text-lg font-bold text-[#111727]">{usesTables ? 'Takeaway, delivery and counter, to pay' : 'Orders to pay'}</h2>
                    {otherBills.length === 0 && <p className="rounded-xl border border-dashed border-[#c9d0d9] px-4 py-10 text-center text-sm text-[#5b6472]">Everything is paid.</p>}
                    <ul className="divide-y divide-[#e5e8ec] rounded-xl border border-[#e5e8ec] bg-white empty:hidden">
                        {otherBills.map((bill) => (
                            <li key={bill.key} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 text-sm text-[#111727]">
                                <div className="min-w-0 flex-1 basis-48">
                                    <p className="font-semibold">{bill.title}{bill.orders[0].customerName && <span className="font-normal text-[#5b6472]">, {bill.orders[0].customerName}</span>}</p>
                                    <p className="truncate text-[#5b6472]">{billLines(bill.orders).map((line) => `${line.quantity}x ${line.name}`).join(', ')}</p>
                                    <p className="text-[13px] text-[#5b6472]">{STATE[bill.orders[0].status]}, {sittingTime(bill.orders[0].createdAt, data.now)} ago</p>
                                </div>
                                <span className="text-lg font-bold tabular-nums">{formatRs(billTotals(bill.orders).total)}</span>
                                {canPay && <Button size="sm" onClick={() => setCollecting(bill.orders[0])}>Take payment</Button>}
                            </li>
                        ))}
                    </ul>
                </section>
            )}
            {customQr && <CustomQr branchId={branchId} onClose={() => setCustomQr(false)} />}

            <Modal isOpen={Boolean(open && openOrders.length) && !collecting} onClose={() => setOpenId(null)} title={open ? `Table ${open.label}` : ''} theme="light" size="sm" fullContent>
                {open && openOrders.length > 0 && (
                    <div className="flex max-h-[75dvh] flex-col text-[#111727]">
                        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5 text-sm">
                            <p className="text-[#5b6472]">Here for {sittingTime(openOrders[0].createdAt, data.now)}{openOrders.some((order) => order.guestCount) && `, ${openOrders.reduce((sum, order) => sum + (order.guestCount ?? 0), 0)} guests`}</p>
                            {openOrders.map((order) => (
                                <section key={order.id}>
                                    <h3 className="flex justify-between gap-2 border-b border-[#e5e8ec] pb-1.5 font-semibold">
                                        <span>#{orderNumber(order)}<span className="font-normal text-[#5b6472]">, {sittingTime(order.createdAt, data.now)} ago</span></span>
                                        <span className={cn('font-medium', order.status === OrderStatus.READY ? 'text-[#15703f]' : 'text-[#5b6472]')}>{STATE[order.status]}{order.paidAt && ', paid'}</span>
                                    </h3>
                                    <ul className="mt-2 space-y-1">
                                        {billLines([order]).map((line) => <li key={line.key} className="flex justify-between gap-3"><span><b className="mr-1.5">{line.quantity}x</b>{line.name}</span><span className="tabular-nums">{formatRs(line.amount)}</span></li>)}
                                    </ul>
                                </section>
                            ))}
                        </div>
                        <footer className="flex-none space-y-3 border-t border-[#e5e8ec] p-5">
                            <p className="flex items-baseline justify-between"><span className="font-semibold">{unpaid.length ? 'Bill so far' : 'Everything is paid'}</span>{unpaid.length > 0 && <span className="text-2xl font-bold tabular-nums">{formatRs(billTotals(unpaid).total)}</span>}</p>
                            <div className="flex gap-2">
                                <Button size="sm" variant="outline" className="flex-1" onClick={() => { setOpenId(null); onOrder(open); }}><Icon name="plus" />Add items</Button>
                                {canPay && unpaid.length > 0 && <Button size="sm" className="flex-1" onClick={() => setCollecting(unpaid[0])}>Take payment</Button>}
                            </div>
                        </footer>
                    </div>
                )}
            </Modal>
            {collecting && (
                <CollectPayment
                    order={collecting}
                    onClose={() => setCollecting(null)}
                    onPaid={(orders) => {
                        toast.success(`${billTitle(orders[0])} is paid`);
                        setCollecting(null);
                        setOpenId(null);
                        void reload();
                    }}
                />
            )}
        </div>
    );
}

const STATE: Record<OrderStatus, string> = {
    [OrderStatus.PENDING]: 'Waiting for kitchen',
    [OrderStatus.PREPARING]: 'Cooking',
    [OrderStatus.READY]: 'Ready to serve',
    [OrderStatus.COMPLETED]: 'Served',
    [OrderStatus.CANCELLED]: 'Cancelled',
    [OrderStatus.CANCELLATION_PENDING]: 'Cancel requested',
};

/** A table seen from above, with chairs that fill in when people sit down. */
function TableCard({ table, orders, now, onClick }: { table: RestaurantTable; orders: Order[]; now: number; onClick: () => void }) {
    const taken = orders.length > 0;
    const ready = orders.some((order) => order.status === OrderStatus.READY);
    const cooking = orders.some((order) => order.status === OrderStatus.PENDING || order.status === OrderStatus.PREPARING);
    const unpaid = orders.filter((order) => !order.paidAt);
    const state = !taken ? 'Free' : ready ? 'Food ready' : cooking ? 'Cooking' : unpaid.length ? 'Served, to pay' : 'Paid';
    const chair = cn('h-2.5 w-9 rounded-full', !taken ? 'bg-[#dfe3e8]' : ready ? 'bg-[#16a34a]' : 'bg-brand-600');
    const chairs = <span className="flex justify-center gap-5" aria-hidden="true"><i className={chair} /><i className={chair} /></span>;
    return (
        <button type="button" onClick={onClick} className="group block w-full space-y-1 rounded-xl text-left focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brand-600">
            {chairs}
            <span className={cn(
                'flex min-h-32 flex-col justify-between rounded-xl border-2 p-3.5 transition-colors',
                !taken ? 'border-[#dfe3e8] bg-white group-hover:border-brand-400' : ready ? 'border-[#16a34a] bg-[#eefaf2]' : 'border-brand-600 bg-brand-50'
            )}>
                <span className="flex items-start justify-between gap-2">
                    <span className="text-lg font-bold leading-tight text-[#111727]">Table {table.label}</span>
                    {taken && <span className="whitespace-nowrap pt-0.5 text-xs font-medium text-[#3d4653]">{sittingTime(orders[0].createdAt, now)}</span>}
                </span>
                {taken ? (
                    <span className="block">
                        <span className="block text-xl font-bold tabular-nums text-[#111727]">{unpaid.length ? formatRs(billTotals(unpaid).total) : 'Paid'}</span>
                        <span className={cn('block text-[13px] font-semibold', ready ? 'text-[#15703f]' : 'text-brand-700')}>{state}<span className="font-normal text-[#3d4653]">, {orders.length} {orders.length === 1 ? 'order' : 'orders'}</span></span>
                    </span>
                ) : <span className="text-sm text-[#5b6472]">Free, tap to order</span>}
            </span>
            {chairs}
        </button>
    );
}
