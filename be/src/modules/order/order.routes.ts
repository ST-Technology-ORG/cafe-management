import { Router } from 'express';
import { OrderController } from './order.controller';
import { authenticate } from '../../middleware/auth';
import { requireRole } from '../../middleware/rbac';
import { logged, rupees } from '../../utils/activity';
import { orderName } from '../../utils/pdf';
import { requireBranchFeature } from '../../utils/features';
import { requireOpenCafe } from '../../utils/suspension';

const router: Router = Router();

// Public route for customers to create orders
router.post('/', requireOpenCafe((req) => req.body?.branchId), requireBranchFeature('qrOrdering', (req) => req.body?.branchId), OrderController.createOrderValidation, OrderController.createOrder);

// Public routes to get orders (for customer)
router.get('/device/:deviceId', OrderController.listOrdersByDevice);
router.get('/:id', OrderController.getOrder);
router.get('/:id/payment-qr', OrderController.getPaymentQr);

// Protected routes for staff
router.get(
    '/',
    authenticate,
    requireRole('ADMIN', 'MANAGER', 'SUPER_ADMIN','EMPLOYEE'),
    OrderController.listOrders
);

router.put(
    '/:id/status',
    authenticate,
    requireRole('ADMIN', 'MANAGER', 'SUPER_ADMIN','EMPLOYEE'),
    logged('orders', ({ body }, order) => (body.status === 'CANCELLED' ? `Cancelled order ${orderName(order)}, ${rupees(order.totalAmount)}` : null)),
    OrderController.updateOrderStatus
);

export default router;
