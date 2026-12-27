import { Order, OrderStatus } from '@/lib/types';
import { formatOrderItemName } from './order-items';
import { orderNumber } from './order-number';
import { orderTypeLabel } from './order-helpers';

/** What one customer or table pays together. */
export interface Bill {
    key: string;
    title: string;
    tableId?: string;
    orders: Order[];
}

/** All unpaid orders of a table make one bill; any other order is a bill of its own. Oldest order first. */
export const groupBills = (orders: Order[]): Bill[] => {
    const bills = new Map<string, Bill>();
    for (const order of [...orders].sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
        const key = order.table && order.tableId ? order.tableId : order.id;
        const bill = bills.get(key);
        if (bill) bill.orders.push(order);
        else bills.set(key, { key, title: billTitle(order), tableId: order.table ? order.tableId : undefined, orders: [order] });
    }
    return [...bills.values()];
};

export const billTitle = (order: Order) => (order.table ? `Table ${order.table.label}` : `${orderTypeLabel(order.orderType)} #${orderNumber(order)}`);

const round = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;

/** Rounds each order by itself, exactly like the server, so the total shown is the total charged. */
export const billTotals = (orders: Order[], percent?: number) => {
    const discounts = orders.map((order) => (percent === undefined ? order.discountAmount : round(order.subtotalAmount * (percent / 100))));
    const subtotal = round(orders.reduce((sum, order) => sum + order.subtotalAmount, 0));
    const total = round(orders.reduce((sum, order, index) => sum + (percent === undefined ? order.totalAmount : round(Math.max(order.subtotalAmount - discounts[index], 0))), 0));
    return { subtotal, discount: round(subtotal - total), total };
};

/** The same dish at the same price is one line, however many times the table ordered it. */
export const billLines = (orders: Order[]) => {
    const lines = new Map<string, { key: string; name: string; quantity: number; amount: number }>();
    orders.flatMap((order) => order.items).forEach((item) => {
        const key = `${item.menuItemId}:${item.price}`;
        const line = lines.get(key) ?? { key, name: formatOrderItemName(item), quantity: 0, amount: 0 };
        lines.set(key, { ...line, quantity: line.quantity + item.quantity, amount: line.amount + item.price * item.quantity });
    });
    return [...lines.values()];
};

export const isServed = (order: Order) => order.status === OrderStatus.COMPLETED;

export const sittingTime = (since: string, now: number) => {
    const minutes = Math.max(0, Math.floor((now - new Date(since).getTime()) / 60000));
    if (minutes < 60) return `${minutes} min`;
    if (minutes < 1440) return `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
    const days = Math.floor(minutes / 1440);
    return `${days} ${days === 1 ? 'day' : 'days'}`;
};
