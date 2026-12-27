import { Order, OrderType } from '@/lib/types';
import { billLines } from './bills';
import { formatDate } from './format';
import { orderTypeLabel } from './order-helpers';
import { orderNumber } from './order-number';

const STYLE = `
@page { size: 80mm auto; margin: 4mm; }
body { margin: 0; font-family: Arial, sans-serif; color: #000; }
h1 { font-size: 26px; margin: 0; text-align: center; }
.info { font-size: 13px; text-align: center; margin: 4px 0 8px; }
ul { list-style: none; margin: 0; padding: 0; border-top: 2px dashed #000; border-bottom: 2px dashed #000; }
li { display: flex; gap: 10px; font-size: 19px; font-weight: bold; padding: 6px 0; }
li b { min-width: 34px; }
`;

/** Prints the kitchen ticket: where the food goes and what to cook, in large print and without prices. */
export function printKot(order: Order) {
    const frame = document.createElement('iframe');
    frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
    document.body.appendChild(frame);
    const page = frame.contentDocument!;
    // Set as text, never as HTML, because dish names are typed by people.
    const add = (parent: Element, tag: string, text = '', className = '') => {
        const element = page.createElement(tag);
        element.textContent = text;
        if (className) element.className = className;
        parent.appendChild(element);
        return element;
    };
    page.title = `KOT ${orderNumber(order)}`;
    add(page.head, 'style', STYLE);
    const isDineIn = !order.orderType || order.orderType === OrderType.DINE_IN;
    add(page.body, 'h1', isDineIn && order.table ? `Table ${order.table.label}` : order.tokenNumber ? `Token #${order.tokenNumber}` : orderTypeLabel(order.orderType));
    const details = ['KOT', `#${orderNumber(order)}`, formatDate(order.createdAt, 'd MMM, h:mm a')];
    if (!isDineIn && order.tokenNumber) details.push(orderTypeLabel(order.orderType));
    if (order.customerName) details.push(order.customerName);
    add(page.body, 'div', details.join('  |  '), 'info');
    const list = add(page.body, 'ul');
    billLines([order]).forEach((line) => {
        const row = add(list, 'li');
        add(row, 'b', `${line.quantity}x`);
        add(row, 'span', line.name);
    });
    frame.contentWindow!.focus();
    frame.contentWindow!.print();
    setTimeout(() => frame.remove(), 120_000);
}
