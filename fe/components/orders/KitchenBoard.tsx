import Button from '@/components/ui/Button';
import { Order, OrderStatus, OrderType } from '@/lib/types';
import { cn } from '@/lib/utils/cn';
import { NEXT_STEP, orderPlace } from '@/lib/utils/order-helpers';
import { formatOrderItemName } from '@/lib/utils/order-items';
import { orderNumber } from '@/lib/utils/order-number';

const COLUMNS = [
    { status: OrderStatus.PENDING, title: 'New', dot: '#e0a100' },
    { status: OrderStatus.PREPARING, title: 'Preparing', dot: '#3b82f6' },
    { status: OrderStatus.READY, title: 'Ready', dot: '#16a34a' },
];
const LATE_MINUTES = 20;

const waited = (minutes: number) => (minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`);

/** Kitchen tickets in three columns, oldest first. */
export default function KitchenBoard({ orders, now, savingId, onMove, onOpen }: {
    orders: Order[];
    now: number;
    savingId: string | null;
    onMove: (order: Order, status: OrderStatus) => void;
    onOpen?: (order: Order) => void;
}) {
    return (
        <div className="grid gap-4 md:grid-cols-3">
            {COLUMNS.map((column) => {
                const tickets = orders.filter((order) => order.status === column.status).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
                const step = NEXT_STEP[column.status]!;
                return (
                    <section key={column.status} className="panel self-start">
                        <h2 className="flex items-center gap-2 border-b border-[#e5e8ec] px-4 py-3 text-[15px] font-semibold">
                            <span className="h-2.5 w-2.5 rounded-sm" style={{ background: column.dot }} />
                            {column.title}
                            <span className="ml-auto text-[#5b6472]">{tickets.length}</span>
                        </h2>
                        <div className="space-y-3 p-3">
                            {tickets.length === 0 && <p className="py-8 text-center text-sm text-[#5b6472]">No orders</p>}
                            {tickets.map((order) => {
                                const minutes = Math.max(0, Math.floor((now - new Date(order.createdAt).getTime()) / 60000));
                                const late = minutes >= LATE_MINUTES;
                                return (
                                    <article key={order.id} className={cn('rounded-lg border p-3', late ? 'border-[#f0b4bb]' : 'border-[#e5e8ec]')}>
                                        <div className="flex items-baseline justify-between gap-2">
                                            <p className="text-lg font-bold leading-tight">{orderPlace(order)}</p>
                                            <p className={cn('whitespace-nowrap text-[13px] font-semibold', late ? 'text-[#b42336]' : 'text-[#5b6472]')}>{late && 'Late, '}{waited(minutes)}</p>
                                        </div>
                                        <p className="text-[13px] text-[#5b6472]">
                                            #{orderNumber(order)}
                                            {order.customerName && `, ${order.customerName}`}
                                            {order.orderType === OrderType.DINE_IN && order.guestCount ? `, ${order.guestCount} ${order.guestCount === 1 ? 'guest' : 'guests'}` : ''}
                                        </p>
                                        <ul className="my-3 space-y-1 text-sm">
                                            {order.items.map((item) => (
                                                <li key={item.id} className="flex gap-2"><b className="w-7 flex-none">{item.quantity}x</b>{formatOrderItemName(item)}</li>
                                            ))}
                                        </ul>
                                        <div className="flex gap-2">
                                            <Button size="sm" className="flex-1" isLoading={savingId === order.id} disabled={savingId !== null} onClick={() => onMove(order, step.status)}>{step.action}</Button>
                                            {onOpen && <Button size="sm" variant="outline" onClick={() => onOpen(order)} aria-label={`Open order ${orderNumber(order)}`}>Open</Button>}
                                        </div>
                                    </article>
                                );
                            })}
                        </div>
                    </section>
                );
            })}
        </div>
    );
}
