import { Response } from 'express';
import { AuthRequest } from '../../middleware/auth';
import { StaffService } from './staff.service';
import { OrderService } from '../order/order.service';
import { generateKOT, generateBill, joinOrders, OrderWithItems } from '../../utils/pdf';
import { safeErrorMessage } from '../../utils/errors';
import prisma from '../../config/database';
import { AccountingService } from '../accounting/accounting.service';
import { billQrText, qrDataUrl, readMerchantQr } from '../../utils/nepal-qr';
import { isPaymentMethod } from '../../utils/payment-methods';
import { can, NOT_ALLOWED } from '../../utils/permissions';
import { LoyaltyService, spreadReward } from '../loyalty/loyalty.service';
import { billLook } from '../settings/print-settings';

// Owners reach every branch of their cafe; everyone else only the branches they are assigned to.
const paymentScope = (req: AuthRequest) => {
    const isOwner = req.user?.role === 'ADMIN' || req.user?.role === 'SUPER_ADMIN';
    return { tenantId: req.user?.tenantId ?? '', branchIds: isOwner ? undefined : req.user?.branchIds ?? [] };
};

const discountFrom = (value: unknown) => (value === undefined || value === null || value === '' ? undefined : Number(value));

const sendBill = async (res: Response, orders: OrderWithItems[]) => {
    const bill = joinOrders(orders);
    const pdf = await generateBill(bill, await AccountingService.billTax(bill), await billLook(bill.tenantId, bill.branchId));
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Content-Disposition', `attachment; filename=Bill-${bill.tokenNumber || bill.id}.pdf`);
    res.send(pdf);
};

export class StaffController {
    static async getActiveOrders(req: AuthRequest, res: Response) {
        try {
            const queryBranchId = req.query.branchId as string;
            const userBranchIds = req.user?.branchIds || [];
            const branchId = queryBranchId || (userBranchIds.length > 0 ? userBranchIds[0] : undefined);
            const tenantId = req.user?.tenantId;

            if (!tenantId) {
                return res.status(400).json({ error: 'Tenant context missing' });
            }
            if (!branchId) {
                return res.status(400).json({ error: 'Branch ID missing' });
            }

            // Verify if manager/employee has access to this branch
            if (req.user?.role === 'MANAGER' || req.user?.role === 'EMPLOYEE') {
                if (!userBranchIds.includes(branchId)) {
                    return res.status(403).json({ error: 'Forbidden: Not your branch' });
                }
            }

            const orders = await StaffService.getActiveOrders(branchId, tenantId);

            res.json(orders);
        } catch (error) {
            res.status(500).json({
                error: safeErrorMessage(error, 'Failed to fetch active orders'),
            });
        }
    }

    static async getOrdersByStatus(req: AuthRequest, res: Response) {
        try {
            const { status } = req.params as { status: string };
            const queryBranchId = req.query.branchId as string;
            const userBranchIds = req.user?.branchIds || [];
            const branchId = queryBranchId || (userBranchIds.length > 0 ? userBranchIds[0] : undefined);
            const tenantId = req.user?.tenantId;

            if (!tenantId) {
                return res.status(400).json({ error: 'Tenant context missing' });
            }
            if (!branchId) {
                return res.status(400).json({ error: 'Branch ID missing' });
            }

            // Verify if manager/employee has access to this branch
            if (req.user?.role === 'MANAGER' || req.user?.role === 'EMPLOYEE') {
                if (!userBranchIds.includes(branchId)) {
                    return res.status(403).json({ error: 'Forbidden: Not your branch' });
                }
            }

            const orders = await StaffService.getOrdersByStatus(branchId, status, tenantId);

            res.json(orders);
        } catch (error) {
            res.status(500).json({
                error: safeErrorMessage(error, 'Failed to fetch orders'),
            });
        }
    }

    static async getUnpaidOrders(req: AuthRequest, res: Response) {
        try {
            const { tenantId, branchIds } = paymentScope(req);
            const branchId = (req.query.branchId as string) || branchIds?.[0];
            if (!branchId) return res.status(400).json({ error: 'Branch ID missing' });
            if (branchIds && !branchIds.includes(branchId)) {
                return res.status(403).json({ error: 'Forbidden: Not your branch' });
            }
            res.json(await OrderService.listUnpaidOrders(branchId, tenantId));
        } catch (error) {
            res.status(500).json({ error: safeErrorMessage(error, 'Failed to fetch unpaid orders') });
        }
    }

    static async recordPayment(req: AuthRequest, res: Response) {
        try {
            const { method } = req.body;
            if (!isPaymentMethod(method)) return res.status(400).json({ error: 'Choose how the customer paid' });
            const payment = { method, userId: req.user!.id };
            res.json(await OrderService.setPayment(req.params.id as string, payment, paymentScope(req)));
        } catch (error) {
            res.status(400).json({ error: safeErrorMessage(error, 'Failed to record the payment') });
        }
    }

    static async undoPayment(req: AuthRequest, res: Response) {
        try {
            res.json(await OrderService.setPayment(req.params.id as string, null, paymentScope(req)));
        } catch (error) {
            res.status(400).json({ error: safeErrorMessage(error, 'Failed to undo the payment') });
        }
    }

    /** A QR for any amount: part of a bill, several orders together, or the owner's Rs 1 test. */
    static async createPaymentQr(req: AuthRequest, res: Response) {
        try {
            const { branchId, amount, remark } = req.body;
            const { tenantId, branchIds } = paymentScope(req);
            if (typeof branchId !== 'string' || (branchIds && !branchIds.includes(branchId))) {
                return res.status(403).json({ error: 'Forbidden: Not your branch' });
            }
            const branch = await prisma.branch.findFirst({
                where: { id: branchId, tenantId, isActive: true },
                select: { paymentQr: true },
            });
            if (!branch?.paymentQr) return res.status(400).json({ error: 'Add your payment QR to this branch first' });
            const text = billQrText(branch.paymentQr, Number(amount), String(remark ?? ''));
            res.json({
                qr: await qrDataUrl(text),
                amount: Number(amount),
                remark: String(remark ?? ''),
                merchantName: readMerchantQr(branch.paymentQr).merchantName,
            });
        } catch (error) {
            res.status(400).json({ error: safeErrorMessage(error, 'Failed to make the QR') });
        }
    }

    static async completeOrder(req: AuthRequest, res: Response) {
        try {
            const { id } = req.params;
            const staffId = req.user?.id;
            const tenantId = req.user?.tenantId;
            const userBranchIds = req.user?.branchIds || [];
            
            // For managers/employees, retrieve the order first to check branch access
            if (req.user?.role === 'MANAGER' || req.user?.role === 'EMPLOYEE') {
                const order = await OrderService.getOrder(id as string, tenantId);
                if (!userBranchIds.includes(order.branchId)) {
                    return res.status(403).json({ error: 'Forbidden: Not your branch' });
                }
            }

            if (!staffId) {
                return res.status(401).json({ error: 'Unauthorized' });
            }

            const order = await StaffService.completeOrder(id as string, staffId, tenantId, userBranchIds);

            res.json(order);
        } catch (error) {
            res.status(400).json({
                error: safeErrorMessage(error, 'Failed to complete order'),
            });
        }
    }

    static async generateKOT(req: AuthRequest, res: Response) {
        try {
            const { id } = req.params;
            const order = await OrderService.getOrder(id as string, req.user?.tenantId);

            const pdfBuffer = await generateKOT(order);

            res.setHeader('Content-Type', 'application/pdf');
            res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
            res.setHeader('Pragma', 'no-cache');
            res.setHeader('Expires', '0');
            res.setHeader(
                'Content-Disposition',
                `attachment; filename=KOT-${order.tokenNumber || order.id}.pdf`
            );
            res.send(pdfBuffer);
        } catch (error) {
            res.status(400).json({
                error: safeErrorMessage(error, 'Failed to generate KOT'),
            });
        }
    }

    /** The bill this order belongs to; at a table that is everything the table still has to pay. */
    static async generateBill(req: AuthRequest, res: Response) {
        try {
            await sendBill(res, await OrderService.billOrders(req.params.id as string, paymentScope(req)));
        } catch (error) {
            res.status(400).json({ error: safeErrorMessage(error, 'Failed to generate bill') });
        }
    }

    static async getBillOrders(req: AuthRequest, res: Response) {
        try {
            res.json(await OrderService.billOrders(req.params.id as string, paymentScope(req)));
        } catch (error) {
            res.status(400).json({ error: safeErrorMessage(error, 'Failed to load the bill') });
        }
    }

    static async payBill(req: AuthRequest, res: Response) {
        try {
            const { orderIds, method, discountPercentage, loyalty, offerCode } = req.body;
            if (!isPaymentMethod(method)) return res.status(400).json({ error: 'Choose how the customer paid' });
            // A coupon is the owner's own offer, so using one needs no permission to give discounts.
            const discount = offerCode ? undefined : discountFrom(discountPercentage);
            if (discount !== undefined && !(await can(req.user, 'discounts'))) return res.status(403).json({ error: NOT_ALLOWED });
            const stampCard = loyalty?.phone ? { phone: loyalty.phone, name: loyalty.name, useReward: loyalty.useReward === true } : undefined;
            res.json(await OrderService.payBill(orderIds, { method, userId: req.user!.id, discountPercentage: discount, offerCode, loyalty: stampCard }, paymentScope(req)));
        } catch (error) {
            res.status(400).json({ error: safeErrorMessage(error, 'Failed to record the payment') });
        }
    }

    /** The bill to show before paying, with the discount staff are about to give. Changes nothing. */
    static async printBill(req: AuthRequest, res: Response) {
        try {
            const orders = await OrderService.ordersForBill(req.body.orderIds, paymentScope(req));
            const { phone, useReward } = req.body.loyalty ?? {};
            const { orders: amounts, offer, shares: coupons } = await OrderService.priceBill(orders, { discountPercentage: discountFrom(req.body.discountPercentage), offerCode: req.body.offerCode });
            const reward = phone && useReward === true ? (await LoyaltyService.preview(paymentScope(req).tenantId, phone, amounts)).reward : 0;
            const shares = spreadReward(amounts, reward);
            await sendBill(
                res,
                orders.map((order, index) => {
                    if (order.paidAt) return order;
                    const { subtotalAmount, discountPercentage, discountAmount, totalAmount } = amounts[index]!;
                    const share = shares[index]!;
                    return { ...order, subtotalAmount, discountPercentage, discountAmount: discountAmount + share, totalAmount: totalAmount - share, rewardAmount: share, offerCode: offer?.code ?? null, offerAmount: coupons[index]! };
                }) as unknown as OrderWithItems[]
            );
        } catch (error) {
            res.status(400).json({ error: safeErrorMessage(error, 'Failed to generate bill') });
        }
    }

    /** What a coupon takes off this bill, or why it cannot be used. Changes nothing. */
    static async previewOffer(req: AuthRequest, res: Response) {
        try {
            const orders = await OrderService.ordersForBill(req.body.orderIds, paymentScope(req));
            const { offer } = await OrderService.priceBill(orders, { offerCode: req.body.offerCode || ' ' });
            res.json(offer);
        } catch (error) {
            res.status(400).json({ error: safeErrorMessage(error, 'Could not check the coupon') });
        }
    }

    /** The customer's stamps, and what their reward would take off this bill. */
    static async previewLoyalty(req: AuthRequest, res: Response) {
        try {
            const orders = await OrderService.ordersForBill(req.body.orderIds, paymentScope(req));
            const { orders: amounts } = await OrderService.priceBill(orders, { discountPercentage: discountFrom(req.body.discountPercentage), offerCode: req.body.offerCode });
            res.json(await LoyaltyService.preview(paymentScope(req).tenantId, req.body.phone, amounts));
        } catch (error) {
            res.status(400).json({ error: safeErrorMessage(error, 'Could not look up the stamp card') });
        }
    }

    static async getSharedItemNotifications(req: AuthRequest, res: Response) {
        try {
            const queryBranchId = req.query.branchId as string;
            const userBranchIds = req.user?.branchIds || [];
            const branchId = queryBranchId || (userBranchIds.length > 0 ? userBranchIds[0] : undefined);
            const tenantId = req.user?.tenantId;
            const sinceRaw = req.query?.since as string | undefined;

            if (!tenantId) {
                return res.status(400).json({ error: 'Tenant context missing' });
            }
            if (!branchId) {
                return res.status(400).json({ error: 'Branch ID missing' });
            }

            // Verify branch access for shared notifications
            if (req.user?.role === 'MANAGER' || req.user?.role === 'EMPLOYEE') {
                if (!userBranchIds.includes(branchId)) {
                    return res.status(403).json({ error: 'Forbidden: Not your branch' });
                }
            }

            const since = sinceRaw ? new Date(sinceRaw) : undefined;
            const sinceDate = since && !isNaN(since.getTime()) ? since : undefined;

            const notifications = await StaffService.getSharedItemNotifications(
                branchId,
                tenantId,
                sinceDate
            );

            res.json(notifications);
        } catch (error) {
            res.status(500).json({
                error: safeErrorMessage(error, 'Failed to fetch shared item notifications'),
            });
        }
    }

    static async getOrderNotifications(req: AuthRequest, res: Response) {
        try {
            const queryBranchId = req.query.branchId as string;
            const userBranchIds = req.user?.branchIds || [];
            const branchId = queryBranchId || (userBranchIds.length > 0 ? userBranchIds[0] : undefined);
            const tenantId = req.user?.tenantId;
            const sinceRaw = req.query?.since as string | undefined;

            if (!tenantId) {
                return res.status(400).json({ error: 'Tenant context missing' });
            }
            if (!branchId) {
                return res.status(400).json({ error: 'Branch ID missing' });
            }

            // Verify branch access for order notifications
            if (req.user?.role === 'MANAGER' || req.user?.role === 'EMPLOYEE') {
                if (!userBranchIds.includes(branchId)) {
                    return res.status(403).json({ error: 'Forbidden: Not your branch' });
                }
            }

            const since = sinceRaw ? new Date(sinceRaw) : undefined;
            const sinceDate = since && !isNaN(since.getTime()) ? since : undefined;

            const notifications = await StaffService.getOrderNotifications(branchId, tenantId, sinceDate);

            res.json(notifications);
        } catch (error) {
            res.status(500).json({
                error: safeErrorMessage(error, 'Failed to fetch order notifications'),
            });
        }
    }
}
