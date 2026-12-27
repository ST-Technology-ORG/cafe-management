'use client';

import { useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { format, startOfDay, startOfWeek } from 'date-fns';
import LoadState from '@/components/operations/LoadState';
import { toDateInput } from '@/components/operations/ResourcePage';
import { Column, DataTable, PageHeader, RowButton, Tabs } from '@/components/operations/ui';
import KitchenBoard from '@/components/orders/KitchenBoard';
import Icon from '@/components/shell/Icon';
import OrderDetailModal from '@/components/staff/OrderDetailModal';
import Button from '@/components/ui/Button';
import Modal from '@/components/ui/Modal';
import Toast from '@/components/ui/Toast';
import { orderService } from '@/lib/api/order-service';
import { useCan } from '@/lib/hooks/use-can';
import { useLoad } from '@/lib/hooks/use-load';
import { useMoveOrder } from '@/lib/hooks/use-move-order';
import { useAuthStore } from '@/lib/store/auth-store';
import { Order, OrderStatus, OrderType } from '@/lib/types';
import { cn } from '@/lib/utils/cn';
import { formatRs } from '@/lib/utils/currency';
import { NEXT_STEP, ORDER_TYPE_LABELS, orderPlace, orderTypeLabel } from '@/lib/utils/order-helpers';
import { formatOrderItemName } from '@/lib/utils/order-items';
import { orderNumber } from '@/lib/utils/order-number';
import { paymentLabel } from '@/lib/utils/payment-methods';
import { printPdf } from '@/lib/utils/print-pdf';

type View = 'table' | 'kitchen';
type Show = 'LIVE' | 'ALL' | 'COMPLETED' | 'CANCELLED';
type Period = 'TODAY' | 'WEEK' | 'ALL' | 'CUSTOM';

const SHOW: { id: Show; name: string }[] = [
    { id: 'LIVE', name: 'Live' },
    { id: 'ALL', name: 'All' },
    { id: 'COMPLETED', name: 'Completed' },
    { id: 'CANCELLED', name: 'Cancelled' },
];

const STATUS: Record<OrderStatus, { name: string; look: string }> = {
    [OrderStatus.PENDING]: { name: 'New', look: 'bg-[#fff0c2] text-[#6e4a00]' },
    [OrderStatus.PREPARING]: { name: 'Preparing', look: 'bg-[#dcf0fc] text-[#125c92]' },
    [OrderStatus.READY]: { name: 'Ready', look: 'bg-[#d6f2e1] text-[#14603a]' },
    [OrderStatus.COMPLETED]: { name: 'Completed', look: 'bg-[#eceff3] text-[#3d4653]' },
    [OrderStatus.CANCELLED]: { name: 'Cancelled', look: 'bg-[#fde0e3] text-[#9b1c2c]' },
    [OrderStatus.CANCELLATION_PENDING]: { name: 'Cancel requested', look: 'bg-[#fde0e3] text-[#9b1c2c]' },
};

const periodDates = (period: Period, from: string, to: string) => {
    if (period === 'TODAY') return { startDate: startOfDay(new Date()).toISOString() };
    if (period === 'WEEK') return { startDate: startOfWeek(new Date(), { weekStartsOn: 1 }).toISOString() };
    if (period === 'ALL') return {};
    return {
        startDate: from ? new Date(`${from}T00:00:00`).toISOString() : undefined,
        endDate: to ? new Date(`${to}T23:59:59.999`).toISOString() : undefined,
    };
};

const itemSummary = (order: Order) => order.items.map((item) => `${item.quantity}x ${formatOrderItemName(item)}`).join(', ');
const isOpen = (order: Order) => order.status !== OrderStatus.COMPLETED && order.status !== OrderStatus.CANCELLED;

function StatusPill({ status }: { status: OrderStatus }) {
    return <span className={cn('whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold', STATUS[status].look)}>{STATUS[status].name}</span>;
}

function Payment({ order }: { order: Order }) {
    if (order.status === OrderStatus.CANCELLED) return <>-</>;
    return order.paidAt
        ? <><span className="font-semibold text-[#14603a]">Paid</span><div className="text-xs text-[#5b6472]">{paymentLabel(order.paymentMethod)}</div></>
        : <span className="whitespace-nowrap font-semibold text-[#8a5300]">Not paid</span>;
}

export default function AdminOrdersPage() {
    const router = useRouter();
    const branchId = useAuthStore((state) => state.selectedBranchId);
    const [view, setView] = useState<View>('table');
    const [show, setShow] = useState<Show>('LIVE');
    const [type, setType] = useState<OrderType | ''>('');
    const [period, setPeriod] = useState<Period>('TODAY');
    const [from, setFrom] = useState(() => toDateInput(new Date()));
    const [to, setTo] = useState(() => toDateInput(new Date()));
    const [search, setSearch] = useState('');
    const [openId, setOpenId] = useState<string | null>(null);
    const canCancel = useCan('cancelOrders');
    const [cancelling, setCancelling] = useState<Order | null>(null);

    // Open orders are shown whatever day they were made, so one left from last night is not missed.
    const live = view === 'kitchen' || show === 'LIVE';
    const { data, failed, reload } = useLoad(
        async () => ({
            live,
            now: Date.now(),
            orders: live
                ? await orderService.getActiveOrders(branchId ?? undefined)
                : await orderService.getOrders({ branchId: branchId ?? undefined, status: show === 'ALL' ? undefined : (show as OrderStatus), ...periodDates(period, from, to) }),
        }),
        [branchId, live, show, period, from, to],
        15000
    );
    const { move, savingId, error, setError } = useMoveOrder(reload);

    // The search box in the top bar looks through every order, not just the current filters.
    useEffect(() => {
        const apply = (term: string) => {
            setSearch(term);
            if (!term) return;
            setView('table');
            setShow('ALL');
            setPeriod('ALL');
        };
        const handle = (event: Event) => apply((event as CustomEvent<string>).detail);
        apply(new URLSearchParams(window.location.search).get('search') ?? '');
        window.addEventListener('orders:search', handle);
        return () => window.removeEventListener('orders:search', handle);
    }, []);

    const orders = useMemo(() => {
        const term = search.trim().replace(/^#/, '').toLowerCase();
        return (data?.orders ?? [])
            .filter((order) => (live ? isOpen(order) : show === 'ALL' || order.status === (show as string)))
            .filter((order) => !type || (order.orderType ?? OrderType.DINE_IN) === type)
            .filter((order) => !term || [order.id, orderNumber(order), order.customerName, order.customerPhone, order.table?.label].some((text) => text?.toLowerCase().includes(term)))
            .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    }, [data, live, show, type, search]);

    const printBill = async (order: Order) => {
        try {
            printPdf(await orderService.generateBill(order.id));
        } catch {
            setError('Could not print this bill');
        }
    };

    const buttons = (order: Order) => {
        const step = NEXT_STEP[order.status];
        return (
            <>
                {step && <RowButton disabled={savingId !== null} onClick={() => void move(order, step.status)}>{savingId === order.id ? 'Saving...' : step.action}</RowButton>}
                {order.status !== OrderStatus.CANCELLED && <RowButton onClick={() => void printBill(order)}>Print bill</RowButton>}
                {isOpen(order) && !order.paidAt && canCancel && <RowButton danger disabled={savingId !== null} onClick={() => setCancelling(order)}>Cancel</RowButton>}
            </>
        );
    };
    const numberButton = (order: Order) => (
        <button type="button" onClick={() => setOpenId(order.id)} className="font-semibold text-brand-600 hover:underline">#{orderNumber(order)}</button>
    );

    const columns: Column<Order>[] = [
        { label: 'Order', render: (order) => <>{numberButton(order)}<div className="whitespace-nowrap text-xs font-normal text-[#5b6472]">{format(new Date(order.createdAt), 'd MMM, h:mm a')}</div></> },
        { label: 'For', render: (order) => <><span className="whitespace-nowrap font-medium">{orderPlace(order)}</span><div className="text-xs text-[#5b6472]">{order.customerName || (order.table ? orderTypeLabel(order.orderType) : 'Guest')}</div>{order.deliveryAddress && <div className="max-w-[200px] text-xs text-[#5b6472]">{order.deliveryAddress}</div>}</> },
        { label: 'Items', render: (order) => <p className="line-clamp-2 min-w-[180px] max-w-[320px] text-[#5b6472]" title={itemSummary(order)}>{itemSummary(order) || 'No items'}</p> },
        { label: 'Total', numeric: true, render: (order) => <b>{formatRs(order.totalAmount)}</b> },
        { label: 'Payment', render: (order) => <Payment order={order} /> },
        { label: 'Status', render: (order) => <StatusPill status={order.status} /> },
    ];

    const control = 'h-10 rounded-lg border px-3 text-sm';
    const filtered = Boolean(search || type);
    const ready = data && data.live === live;

    return (
        <div>
            <Toast message={error} type="error" isVisible={Boolean(error)} onClose={() => setError('')} />
            <PageHeader title="Orders" description="Follow live orders and look up past ones.">
                <Button size="sm" variant="outline" onClick={() => router.push('/staff/kitchen')}><Icon name="flame" />Kitchen mode</Button>
                <Button size="sm" onClick={() => router.push('/staff/orders')}><Icon name="pos" />POS mode</Button>
            </PageHeader>

            <Tabs label="How to show orders" value={view} onChange={setView} tabs={[{ id: 'table', name: 'Table', icon: 'orders' }, { id: 'kitchen', name: 'Kitchen tickets', icon: 'flame' }]} />

            <div className="mb-4 flex flex-wrap items-center gap-2">
                {view === 'table' && (
                    <div role="group" aria-label="Orders to show" className="flex max-w-full gap-1 overflow-x-auto rounded-lg border border-[#e5e8ec] bg-white p-1">
                        {SHOW.map((option) => (
                            <button key={option.id} type="button" aria-pressed={show === option.id} onClick={() => setShow(option.id)} className={cn('min-h-8 whitespace-nowrap rounded-md px-3 text-sm font-medium', show === option.id ? 'bg-[#111727] text-white' : 'text-[#5b6472] hover:bg-[#f5f7f9]')}>
                                {option.name}
                            </button>
                        ))}
                    </div>
                )}
                {!live && (
                    <select value={period} onChange={(event) => setPeriod(event.target.value as Period)} aria-label="Dates" className={control}>
                        <option value="TODAY">Today</option>
                        <option value="WEEK">This week</option>
                        <option value="ALL">All dates</option>
                        <option value="CUSTOM">Choose dates</option>
                    </select>
                )}
                {!live && period === 'CUSTOM' && (
                    <>
                        <input type="date" value={from} max={to} onChange={(event) => setFrom(event.target.value)} aria-label="From" className={control} />
                        <input type="date" value={to} min={from} onChange={(event) => setTo(event.target.value)} aria-label="To" className={control} />
                    </>
                )}
                <select value={type} onChange={(event) => setType(event.target.value as OrderType | '')} aria-label="Order type" className={control}>
                    <option value="">All order types</option>
                    {Object.entries(ORDER_TYPE_LABELS).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
                </select>
                <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Order, table or customer" aria-label="Search orders" className={cn(control, 'w-full sm:ml-auto sm:w-64')} />
            </div>

            {ready && failed && <p role="alert" className="mb-4 rounded-lg bg-[#fff0c2] px-4 py-3 text-sm text-[#6e4a00]">Connection lost. These orders may be out of date.</p>}
            {!ready ? <LoadState failed={failed} onRetry={() => void reload()} /> : orders.length === 0 ? (
                <div className="panel flex flex-col items-center px-4 py-14 text-center">
                    <span className="mb-3 grid h-12 w-12 place-items-center rounded-full bg-brand-100 text-brand-600"><Icon name="orders" className="h-6 w-6" /></span>
                    <p className="font-semibold">{filtered ? 'No orders match' : live ? 'No live orders right now' : 'No orders here'}</p>
                    <p className="mb-4 mt-1 text-sm text-[#5b6472]">{filtered ? 'Try another word or order type.' : live ? 'New orders appear here on their own.' : 'Try other dates.'}</p>
                    {filtered
                        ? <Button size="sm" variant="outline" onClick={() => { setSearch(''); setType(''); }}>Clear filters</Button>
                        : <Button size="sm" onClick={() => router.push('/staff/orders')}><Icon name="plus" />Take an order</Button>}
                </div>
            ) : view === 'kitchen' ? (
                <KitchenBoard orders={orders} now={data.now} savingId={savingId} onMove={(order, status) => void move(order, status)} onOpen={(order) => setOpenId(order.id)} />
            ) : (
                <>
                    <div className="panel hidden md:block"><DataTable columns={columns} rows={orders} empty="" actions={buttons} /></div>
                    <ul className="space-y-3 md:hidden">
                        {orders.map((order) => (
                            <li key={order.id} className="panel p-4">
                                <div className="flex items-start justify-between gap-3">
                                    <div>
                                        <p className="font-semibold">{orderPlace(order)} {numberButton(order)}</p>
                                        <p className="text-[13px] text-[#5b6472]">{format(new Date(order.createdAt), 'd MMM, h:mm a')}{order.customerName && `, ${order.customerName}`}</p>
                                        {order.deliveryAddress && <p className="text-[13px] text-[#5b6472]">{order.deliveryAddress}</p>}
                                    </div>
                                    <StatusPill status={order.status} />
                                </div>
                                <p className="my-2 line-clamp-2 text-sm text-[#5b6472]">{itemSummary(order)}</p>
                                <div className="flex items-end justify-between text-sm"><b>{formatRs(order.totalAmount)}</b><div className="text-right"><Payment order={order} /></div></div>
                                <div className="-mx-2.5 mt-2 flex flex-wrap border-t border-[#e5e8ec] pt-1">{buttons(order)}</div>
                            </li>
                        ))}
                    </ul>
                </>
            )}

            <OrderDetailModal orderId={openId} onClose={() => setOpenId(null)} onUpdate={() => void reload()} />
            <Modal isOpen={cancelling !== null} onClose={() => setCancelling(null)} title="Cancel this order?" size="sm" theme="light">
                <p className="text-sm text-gray-700">{cancelling && `Order #${orderNumber(cancelling)}, ${formatRs(cancelling.totalAmount)}. This cannot be undone.`}</p>
                <div className="mt-6 flex justify-end gap-3">
                    <Button size="sm" variant="ghost" onClick={() => setCancelling(null)}>Keep order</Button>
                    <Button size="sm" variant="danger" onClick={() => { if (cancelling) void move(cancelling, OrderStatus.CANCELLED); setCancelling(null); }}>Cancel order</Button>
                </div>
            </Modal>
        </div>
    );
}
