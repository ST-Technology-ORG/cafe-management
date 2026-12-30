import { Router } from 'express';
import { StaffController } from './staff.controller';
import { authenticate } from '../../middleware/auth';
import { requireRole } from '../../middleware/rbac';
import { OrderController } from '../order/order.controller';
import { logged, rupees } from '../../utils/activity';
import { orderName } from '../../utils/pdf';
import { requirePermission } from '../../utils/permissions';

const router: Router = Router();

const METHODS: Record<string, string> = { CASH_PAYMENT: 'cash', CREDIT_CARD: 'credit card', DEBIT_CARD: 'debit card', FONEPAY: 'Fonepay', UPI: 'UPI', ESEWA: 'eSewa', KHALTI: 'Khalti' };

/** "Took Rs. 243 in cash for Table 1 (#A08640, #C84E62), Rs. 27 discount" */
const paidText = (orders: { id: string; tokenNumber: number | null; table?: { label: string } | null; totalAmount: unknown; discountAmount: unknown; rewardAmount: unknown; offerAmount: unknown; offerCode: string | null; paymentMethod: string }[]) => {
    const sum = (pick: (order: (typeof orders)[number]) => unknown) => orders.reduce((total, order) => total + Math.round(Number(pick(order)) * 100), 0) / 100;
    const [first] = orders;
    if (!first) return null;
    const reward = sum((order) => order.rewardAmount);
    const coupon = sum((order) => order.offerAmount);
    const discount = Math.round((sum((order) => order.discountAmount) - reward - coupon) * 100) / 100;
    const numbers = orders.map(orderName).join(', ');
    return [
        `Took ${rupees(sum((order) => order.totalAmount))} by ${METHODS[first.paymentMethod] ?? first.paymentMethod} for ${first.table ? `Table ${first.table.label} (${numbers})` : numbers}`,
        ...(discount > 0 ? [`${rupees(discount)} discount`] : []),
        ...(coupon > 0 ? [`${rupees(coupon)} off with the coupon ${first.offerCode}`] : []),
        ...(reward > 0 ? [`${rupees(reward)} stamp card reward`] : []),
    ].join(', ');
};

// All staff routes require authentication and MANAGER/EMPLOYEE/ADMIN role
router.use(authenticate);
router.use(requireRole('ADMIN', 'MANAGER', 'EMPLOYEE', 'SUPER_ADMIN'));

// Get active orders for staff's branch
router.post('/orders', OrderController.createOrderValidation, OrderController.createOrder);

// Get active orders for staff's branch
router.get('/orders/active', StaffController.getActiveOrders);

// Get orders by status
router.get('/orders/status/:status', StaffController.getOrdersByStatus);

// Payments: orders still to be paid, recording a payment, undoing one, and a QR for any amount
router.get('/orders/unpaid', StaffController.getUnpaidOrders);
router.put('/orders/:id/payment', requirePermission('takePayments'), logged('payments', (_req, order) => paidText([order])), StaffController.recordPayment);
router.delete(
    '/orders/:id/payment',
    requirePermission('undoPayments'),
    logged('payments', (_req, order) => `Undid the payment of order ${orderName(order)}, ${rupees(order.totalAmount)}`),
    StaffController.undoPayment
);
router.post('/payment-qr', StaffController.createPaymentQr);

// One bill for several orders: what a table owes, taking the payment, and printing it
router.get('/orders/:id/bill-orders', StaffController.getBillOrders);
router.post('/bills/payment', requirePermission('takePayments'), logged('payments', (_req, orders) => paidText(orders)), StaffController.payBill);
router.post('/bills/print', StaffController.printBill);
router.post('/bills/offer', requirePermission('takePayments'), StaffController.previewOffer);
router.post('/bills/loyalty', requirePermission('takePayments'), StaffController.previewLoyalty);

// Complete an order
router.put('/orders/:id/complete', StaffController.completeOrder);

// Generate KOT
router.get('/orders/:id/kot', StaffController.generateKOT);

// Generate Bill
router.get('/orders/:id/bill', StaffController.generateBill);

// Notifications for shared items completed at other branches
router.get('/notifications/shared-items', StaffController.getSharedItemNotifications);
// Notifications for new orders in the current branch
router.get('/notifications/orders', StaffController.getOrderNotifications);

export default router;
