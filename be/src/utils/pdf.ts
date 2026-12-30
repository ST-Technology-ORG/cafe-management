import fs from 'fs';
import path from 'path';
import PDFDocument from 'pdfkit';
import { Order, OrderItem, MenuItem, Branch, Prisma } from '@prisma/client';
import type { BillLook } from '../modules/settings/print-settings';
import { orderQrText, qrPng } from './nepal-qr';

export type OrderWithItems = Order & {
    table?: { label: string } | null;
    branch?: Branch | null;
    orderItems: (OrderItem & {
        menuItem: MenuItem & { branch?: Branch | null };
    })[];
    /** Numbers of the orders on a bill made from several. */
    orderNumbers?: string[];
};

const receiptNumber = (order: Pick<Order, 'id' | 'tokenNumber'>) => String(order.tokenNumber ?? order.id.slice(-6).toUpperCase());

/** "#A08640", for people to recognise an order by. */
export const orderName = (order: Pick<Order, 'id' | 'tokenNumber'>) => `#${receiptNumber(order)}`;

/** Several orders as one, so a table gets a single bill. The same dish at the same price is one line. */
export const joinOrders = (orders: OrderWithItems[]): OrderWithItems => {
    const [first] = orders;
    if (!first || orders.length === 1) return first!;
    const sum = (pick: (order: OrderWithItems) => unknown) => new Prisma.Decimal(orders.reduce((total, order) => total + Math.round(Number(pick(order)) * 100), 0)).div(100);
    const lines = new Map<string, OrderWithItems['orderItems'][number]>();
    orders.flatMap((order) => order.orderItems).forEach((item) => {
        const key = `${item.menuItemId}:${item.price}`;
        const line = lines.get(key);
        lines.set(key, line ? { ...line, quantity: line.quantity + item.quantity } : item);
    });
    const subtotalAmount = sum((order) => order.subtotalAmount);
    const discountAmount = sum((order) => order.discountAmount);
    const rates = new Set(orders.map((order) => Number(order.discountPercentage)));
    return {
        ...first,
        tokenNumber: null,
        orderNumbers: orders.map(receiptNumber),
        customerName: orders.find((order) => order.customerName)?.customerName ?? null,
        customerPhone: orders.find((order) => order.customerPhone)?.customerPhone ?? null,
        orderItems: [...lines.values()],
        subtotalAmount,
        discountAmount,
        rewardAmount: sum((order) => order.rewardAmount),
        offerAmount: sum((order) => order.offerAmount),
        offerCode: orders.find((order) => order.offerCode)?.offerCode ?? null,
        // 0 when the orders had different rates: the bill then shows only the amount.
        discountPercentage: new Prisma.Decimal(rates.size === 1 ? [...rates][0]! : 0),
        totalAmount: sum((order) => order.totalAmount),
        paidAt: orders.every((order) => order.paidAt) ? first.paidAt : null,
    };
};

const PT_PER_MM = 72 / 25.4;
const SUMMARY_GAP = 6;
const MIN_PAGE_HEIGHT = 140;
const SAFETY_BUFFER = 28;

/** Where everything goes on a paper roll of this width. Narrow rolls get smaller margins and letters. */
const layoutFor = (paperWidth: number) => {
    const narrow = paperWidth < 80;
    const pageWidth = paperWidth * PT_PER_MM;
    const PAGE_MARGIN = narrow ? 6 : 10;
    const CONTENT_LEFT_X = PAGE_MARGIN;
    const CONTENT_RIGHT_X = pageWidth - PAGE_MARGIN;
    const CONTENT_WIDTH = CONTENT_RIGHT_X - CONTENT_LEFT_X;
    const [item, qty, price, total] = (narrow ? [0.4, 0.12, 0.23, 0.25] : [0.46, 0.12, 0.2, 0.22]).map((part) => part * CONTENT_WIDTH) as [number, number, number, number];
    return {
        pageWidth,
        PAGE_MARGIN,
        CONTENT_LEFT_X,
        CONTENT_RIGHT_X,
        CONTENT_WIDTH,
        ITEM_COL_WIDTH: item,
        QTY_COL_WIDTH: qty,
        PRICE_COL_WIDTH: price,
        TOTAL_COL_WIDTH: total,
        ITEM_COL_X: CONTENT_LEFT_X,
        QTY_COL_X: CONTENT_LEFT_X + item,
        PRICE_COL_X: CONTENT_LEFT_X + item + qty,
        TOTAL_COL_X: CONTENT_LEFT_X + item + qty + price,
        LINE_SIZE: narrow ? 7 : 8,
    };
};
type Layout = ReturnType<typeof layoutFor>;

const BILL_QR_SIZE = 130;
const LOGO_SIZE = 56;
const BOLD_FONT_PATH = path.resolve(__dirname, '../../fonts/Roboto-Bold.ttf');

const boldFont = () => (fs.existsSync(BOLD_FONT_PATH) ? BOLD_FONT_PATH : 'Helvetica-Bold');

const formatPercentage = (value: number) => {
    if (Number.isInteger(value)) {
        return value.toFixed(0);
    }

    return value.toFixed(2).replace(/\.?0+$/, '');
};

const normalizeCategoryName = (value?: string | null) =>
    (value ?? '')
        .trim()
        .toLowerCase()
        .replace(/[-_]+/g, ' ')
        .replace(/\s+/g, ' ');

const isToppingCategoryName = (value?: string | null) => {
    const normalized = normalizeCategoryName(value);

    return [
        'topping',
        'toppings',
        'addon',
        'addons',
        'add on',
        'add ons',
        'extra',
        'extras',
    ].includes(normalized);
};

const formatReceiptItemName = (item: OrderWithItems['orderItems'][number]) => {
    const name = item.menuItem?.name || 'Item';

    if (!isToppingCategoryName(item.menuItem?.category)) {
        return name;
    }

    return `+ ${name} (Topping)`;
};

const drawRightAlignedSingleLineText = (
    doc: PDFKit.PDFDocument,
    text: string,
    rightX: number,
    y: number,
    minX: number
) => {
    const textWidth = doc.widthOfString(text);
    const x = Math.max(minX, rightX - textWidth);
    doc.text(text, x, y, { lineBreak: false });
};

// Where the order goes, in large print for the kitchen and the waiter.
const receiptHeadings = (order: OrderWithItems) => [
    ...(order.tokenNumber ? [`Token #${order.tokenNumber}`] : []),
    ...(order.orderType === 'TAKEAWAY' ? ['Takeaway'] : order.orderType === 'DELIVERY' ? ['Delivery'] : order.table ? [`Table ${order.table.label}`] : []),
];

/** What a registered cafe has to show on its bills. */
export interface BillTax {
    panNumber: string | null;
    /** VAT included in the total, in rupees; null when not registered for VAT. */
    vat: number | null;
}

const renderReceiptSection = (
    doc: PDFKit.PDFDocument,
    order: OrderWithItems,
    title: string,
    layout: Layout,
    look?: BillLook | null,
    tax?: BillTax | null
) => {
    const {
        CONTENT_LEFT_X, CONTENT_RIGHT_X, CONTENT_WIDTH, ITEM_COL_WIDTH, QTY_COL_WIDTH, PRICE_COL_WIDTH, TOTAL_COL_WIDTH,
        ITEM_COL_X, QTY_COL_X, PRICE_COL_X, TOTAL_COL_X, LINE_SIZE,
    } = layout;
    const SUMMARY_LABEL_X = CONTENT_LEFT_X;
    const centered = { width: CONTENT_WIDTH, align: 'center' } as const;
    const showCustomer = look?.billShowCustomer ?? true;
    doc.x = CONTENT_LEFT_X;
    if (look) {
        if (look.logo) {
            try {
                doc.image(look.logo, CONTENT_LEFT_X + (CONTENT_WIDTH - LOGO_SIZE) / 2, doc.y, { fit: [LOGO_SIZE, LOGO_SIZE], align: 'center' });
                doc.y += LOGO_SIZE + 4;
            } catch {
                // A damaged picture must not stop the bill.
            }
        }
        doc.font(boldFont()).fontSize(13).text(look.billName, CONTENT_LEFT_X, doc.y, centered);
        doc.font('Helvetica').fontSize(8);
        if (look.billAddress) doc.text(look.billAddress, CONTENT_LEFT_X, doc.y + 2, centered);
        if (look.billPhone) doc.text(`Phone: ${look.billPhone}`, CONTENT_LEFT_X, doc.y, centered);
        doc.moveDown();
    }
    doc.fontSize(look ? 10 : 13).text(title, CONTENT_LEFT_X, doc.y, centered);
    doc.moveDown();

    receiptHeadings(order).forEach((heading) => {
        doc.fontSize(18).text(heading, CONTENT_LEFT_X, doc.y, { width: CONTENT_WIDTH, align: 'center' });
        doc.moveDown();
    });

    doc.fontSize(8);
    if (tax?.panNumber) doc.text(`${tax.vat === null ? 'PAN' : 'VAT'} No: ${tax.panNumber}`, CONTENT_LEFT_X, doc.y, { width: CONTENT_WIDTH });
    doc.text(order.orderNumbers ? `Orders: ${order.orderNumbers.map((number) => `#${number}`).join(', ')}` : `Order: #${receiptNumber(order)}`, CONTENT_LEFT_X, doc.y, { width: CONTENT_WIDTH });
    doc.text(`Date: ${order.createdAt.toLocaleString()}`, CONTENT_LEFT_X, doc.y, { width: CONTENT_WIDTH });
    if (showCustomer && order.customerName) {
        doc.text(`Customer: ${order.customerName}`, CONTENT_LEFT_X, doc.y, { width: CONTENT_WIDTH });
    }
    if (showCustomer && order.customerPhone) {
        doc.text(`Phone: ${order.customerPhone}`, CONTENT_LEFT_X, doc.y, { width: CONTENT_WIDTH });
    }
    if (order.deliveryAddress) {
        doc.text(`Deliver to: ${order.deliveryAddress}`, CONTENT_LEFT_X, doc.y, { width: CONTENT_WIDTH });
    }
    doc.moveDown();

    doc.moveTo(CONTENT_LEFT_X, doc.y).lineTo(CONTENT_RIGHT_X, doc.y).stroke();
    doc.moveDown();

    doc.fontSize(LINE_SIZE);
    const headerY = doc.y;
    doc.text('Item', ITEM_COL_X, headerY, { width: ITEM_COL_WIDTH });
    doc.text('Qty', QTY_COL_X, headerY, { width: QTY_COL_WIDTH, align: 'center' });
    doc.text('Price', PRICE_COL_X, headerY, { width: PRICE_COL_WIDTH, align: 'right' });
    doc.text('Total', TOTAL_COL_X, headerY, { width: TOTAL_COL_WIDTH, align: 'right' });
    doc.moveDown();

    doc.moveTo(CONTENT_LEFT_X, doc.y).lineTo(CONTENT_RIGHT_X, doc.y).stroke();
    doc.moveDown(0.5);

    order.orderItems.forEach((item) => {
        const itemTotal = Number(item.price) * item.quantity;
        const rowY = doc.y;
        doc.text(formatReceiptItemName(item), ITEM_COL_X, rowY, { width: ITEM_COL_WIDTH - 2 });
        const nameEnd = doc.y;
        doc.text(item.quantity.toString(), QTY_COL_X, rowY, { width: QTY_COL_WIDTH, align: 'center' });
        doc.text(`${Number(item.price).toFixed(2)}`, PRICE_COL_X, rowY, { width: PRICE_COL_WIDTH, align: 'right' });
        doc.text(`${itemTotal.toFixed(2)}`, TOTAL_COL_X, rowY, { width: TOTAL_COL_WIDTH, align: 'right' });
        // A long name takes more lines than its price.
        doc.y = Math.max(doc.y, nameEnd);
        doc.moveDown(0.5);

        if (item.menuItem.branchId !== order.branchId) {
            const sourceBranchName = item.menuItem.branch?.name || item.menuItem.branchId;
            const noteText = `From branch: ${sourceBranchName}`;
            doc.fontSize(7);
            doc.text(noteText, ITEM_COL_X, doc.y, { width: ITEM_COL_WIDTH });
            doc.fontSize(LINE_SIZE);
            doc.moveDown(0.4);
        }
    });

    doc.moveTo(CONTENT_LEFT_X, doc.y).lineTo(CONTENT_RIGHT_X, doc.y).stroke();
    doc.moveDown();

    const subtotalAmount = Number(order.subtotalAmount || order.totalAmount || 0);
    const rewardAmount = Number(order.rewardAmount || 0);
    const offerAmount = Number(order.offerAmount || 0);
    const discountAmount = Math.round((Number(order.discountAmount || 0) - rewardAmount - offerAmount) * 100) / 100;
    const discountPercentage = Number(order.discountPercentage || 0);
    const reductions: [string, number][] = [];
    if (discountAmount > 0) reductions.push([discountPercentage > 0 ? `Discount (${formatPercentage(discountPercentage)}%):` : 'Discount:', discountAmount]);
    // A very long code would run into the amount.
    if (offerAmount > 0) reductions.push([`Coupon ${(order.offerCode ?? '').slice(0, 16)}:`, offerAmount]);
    if (rewardAmount > 0) reductions.push(['Stamp card reward:', rewardAmount]);
    const hasDiscount = reductions.length > 0;

    doc.font('Helvetica').fontSize(8);

    if (hasDiscount) {
        const subtotalY = doc.y;
        drawRightAlignedSingleLineText(doc, 'Subtotal:', TOTAL_COL_X - SUMMARY_GAP, subtotalY, SUMMARY_LABEL_X);
        drawRightAlignedSingleLineText(doc, `${subtotalAmount.toFixed(2)}`, CONTENT_RIGHT_X, subtotalY, TOTAL_COL_X);

        for (const [label, amount] of reductions) {
            doc.moveDown(1.3);
            const y = doc.y;
            drawRightAlignedSingleLineText(doc, label, TOTAL_COL_X - SUMMARY_GAP, y, SUMMARY_LABEL_X);
            drawRightAlignedSingleLineText(doc, `- ${amount.toFixed(2)}`, CONTENT_RIGHT_X, y, TOTAL_COL_X);
        }

        doc.moveDown(1.5);
    }

    doc.fontSize(9);
    const totalY = doc.y;
    doc.font(boldFont());
    drawRightAlignedSingleLineText(doc, hasDiscount ? 'Net Total:' : 'Total:', TOTAL_COL_X - SUMMARY_GAP, totalY, SUMMARY_LABEL_X);
    drawRightAlignedSingleLineText(doc, `${Number(order.totalAmount || 0).toFixed(2)}`, CONTENT_RIGHT_X, totalY, TOTAL_COL_X);

    if (tax && tax.vat !== null) {
        doc.font('Helvetica').fontSize(8).moveDown(1.5);
        const total = Number(order.totalAmount || 0);
        for (const [label, value] of [['Before VAT:', total - tax.vat], ['13% VAT included:', tax.vat]] as const) {
            const y = doc.y;
            drawRightAlignedSingleLineText(doc, label, TOTAL_COL_X - SUMMARY_GAP, y, SUMMARY_LABEL_X);
            drawRightAlignedSingleLineText(doc, value.toFixed(2), CONTENT_RIGHT_X, y, TOTAL_COL_X);
            doc.moveDown(1.3);
        }
    }

    doc.moveDown(tax && tax.vat !== null ? 1 : 2);
    doc.font('Helvetica');
    doc.fontSize(8).text(look?.billFooter ?? 'Thank you for your order!', CONTENT_LEFT_X, doc.y, centered);
};

/** Draws the same thing on each copy, on paper exactly as long as it needs. */
const print = (layout: Layout, copies: number, draw: (doc: PDFKit.PDFDocument) => void): Promise<Buffer> =>
    new Promise((resolve, reject) => {
        const trial = new PDFDocument({ size: [layout.pageWidth, 14_000], margin: layout.PAGE_MARGIN });
        draw(trial);
        const size: [number, number] = [layout.pageWidth, Math.max(MIN_PAGE_HEIGHT, trial.y + layout.PAGE_MARGIN + SAFETY_BUFFER)];
        trial.end();

        const doc = new PDFDocument({ size, margin: layout.PAGE_MARGIN, autoFirstPage: false });
        const buffers: Buffer[] = [];
        doc.on('data', buffers.push.bind(buffers));
        doc.on('end', () => resolve(Buffer.concat(buffers)));
        doc.on('error', reject);
        for (let copy = 0; copy < copies; copy++) {
            doc.addPage({ size, margin: layout.PAGE_MARGIN });
            doc.font('Helvetica');
            draw(doc);
        }
        doc.end();
    });

export async function generateKOT(order: OrderWithItems): Promise<Buffer> {
    const layout = layoutFor(80);
    return print(layout, 1, (doc) => renderReceiptSection(doc, order, 'KOT', layout));
}

/** On the bill: PAID, or a QR that opens the customer's wallet app with the amount filled in. */
const renderPayment = (doc: PDFKit.PDFDocument, order: OrderWithItems, qr: Buffer | null, { CONTENT_LEFT_X, CONTENT_WIDTH }: Layout) => {
    if (!order.paidAt && !qr) return;
    const line = { width: CONTENT_WIDTH, align: 'center' } as const;
    doc.moveDown(1);
    if (order.paidAt) {
        doc.fontSize(13).text('PAID', CONTENT_LEFT_X, doc.y, line);
        return;
    }
    doc.fontSize(9).text(`Scan to pay Rs. ${Number(order.totalAmount).toFixed(2)}`, CONTENT_LEFT_X, doc.y, line);
    const top = doc.y + 2;
    doc.image(qr!, CONTENT_LEFT_X + (CONTENT_WIDTH - BILL_QR_SIZE) / 2, top, { width: BILL_QR_SIZE });
    doc.fontSize(8).text('eSewa, Khalti or bank app', CONTENT_LEFT_X, top + BILL_QR_SIZE + 2, line);
};

/** `look` is how the branch wants its bills; without it the bill is plain and 80 mm wide. */
export async function generateBill(order: OrderWithItems, tax?: BillTax | null, look?: BillLook | null): Promise<Buffer> {
    const qrText = look?.billShowQr === false ? null : orderQrText({ ...order, branch: order.branch ?? null });
    const qr = qrText ? await qrPng(qrText) : null;
    const layout = layoutFor(look?.paperWidth ?? 80);
    return print(layout, look?.billCopies ?? 1, (doc) => {
        renderReceiptSection(doc, order, 'BILL', layout, look, tax);
        renderPayment(doc, order, qr, layout);
    });
}
