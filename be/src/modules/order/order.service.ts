import { OrderType, PaymentMethod, Prisma } from '@prisma/client';
import { salePrice } from '../menu/menu.service';
import prisma from '../../config/database';
import { BillOrder, LoyaltyService } from '../loyalty/loyalty.service';
import { priceOffer } from './offers';
import { TokenManager } from '../../utils/token';
import { deductOrderStock } from '../../utils/stock';
import { syncBooksSoon } from '../accounting/posting';

const roundCurrency = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;

const normalizeDiscountPercentage = (value?: number) => {
    if (value === undefined || value === null) {
        return 0;
    }

    const numericValue = Number(value);

    if (!Number.isFinite(numericValue)) {
        throw new Error('Discount percentage must be a valid number');
    }

    if (numericValue < 0 || numericValue > 100) {
        throw new Error('Discount percentage must be between 0 and 100');
    }

    return roundCurrency(numericValue);
};

export class OrderService {
    static async createOrder(
        data: {
            branchId: string;
            items: Array<{ menuItemId: string; quantity: number }>;
            customerName?: string;
            customerPhone?: string;
            deviceId?: string;
            orderType?: OrderType;
            paymentMethod?: PaymentMethod;
            discountPercentage?: number;
            tableId?: string;
            guestCount?: number;
            deliveryAddress?: string;
        },
        tenantId?: string
    ) {
        const branch = await prisma.branch.findUnique({
            where: { id: data.branchId },
            select: { id: true, tenantId: true },
        });

        if (!branch) {
            throw new Error('Branch not found');
        }

        if (tenantId && branch.tenantId !== tenantId) {
            throw new Error('Forbidden: Cross-tenant order creation not allowed');
        }

        if (data.tableId) {
            const table = await prisma.table.findFirst({
                where: { id: data.tableId, branchId: data.branchId, isActive: true },
                select: { id: true },
            });

            if (!table) {
                throw new Error('Table not found for this branch');
            }
        }

        // Validate all menu items exist and calculate total
        const menuItems = await prisma.menuItem.findMany({
            where: {
                id: { in: data.items.map((item) => item.menuItemId) },
                tenantId: branch.tenantId,
                isAvailable: true,
                NOT: {
                    disabledBranchIds: { has: data.branchId },
                },
                OR: [
                    { branchId: data.branchId },
                    { sharedBranchIds: { has: data.branchId } },
                ],
            },
        });

        if (menuItems.length !== data.items.length) {
            throw new Error('Some menu items are not available or do not exist');
        }

        // Calculate total amount
        let subtotalAmount = 0;
        const orderItemsData = data.items.map((item) => {
            const menuItem = menuItems.find((mi) => mi.id === item.menuItemId);
            if (!menuItem) {
                throw new Error(`Menu item ${item.menuItemId} not found`);
            }

            const price = salePrice(menuItem);
            const itemTotal = price * item.quantity;
            subtotalAmount += itemTotal;

            return {
                menuItemId: item.menuItemId,
                quantity: item.quantity,
                price,
            };
        });

        subtotalAmount = roundCurrency(subtotalAmount);
        const discountPercentage = normalizeDiscountPercentage(data.discountPercentage);
        const discountAmount = roundCurrency(subtotalAmount * (discountPercentage / 100));
        const totalAmount = roundCurrency(Math.max(subtotalAmount - discountAmount, 0));

        // Generate token only for dine-in orders
        const orderType = data.orderType ?? 'DINE_IN';
        const isDineIn = orderType === 'DINE_IN';
        const tokenNumber = !isDineIn ? null : await TokenManager.generateToken(data.branchId);

        // Create order with items
        const order = await prisma.order.create({
            data: {
                branchId: data.branchId,
                tenantId: branch.tenantId,
                tokenNumber,
                orderType,
                guestCount: isDineIn ? data.guestCount : undefined,
                deliveryAddress: orderType === 'DELIVERY' ? data.deliveryAddress : undefined,
                subtotalAmount,
                totalAmount,
                discountPercentage,
                discountAmount,
                customerName: data.customerName,
                customerPhone: data.customerPhone,
                deviceId: data.deviceId,
                tableId: data.tableId,
                status: 'PENDING',
                paymentMethod: data.paymentMethod ?? 'CASH_PAYMENT',
                orderItems: {
                    create: orderItemsData,
                },
            },
            include: {
                orderItems: {
                    include: {
                        menuItem: {
                            include: {
                                branch: true,
                            },
                        },
                    },
                },
                branch: true,
                table: true,
            },
        });

        return order;
    }

    static async getOrder(id: string, tenantId?: string) {

        const order = await prisma.order.findFirst({
            where: { id, ...(tenantId ? { tenantId } : {}) },
            include: {
                orderItems: {
                    include: {
                        menuItem: {
                            include: {
                                branch: true,
                            },
                        },
                    },
                },
                branch: true,
                table: true,
            },
        });

        if (!order) {
            throw new Error('Order not found');
        }

        return order;
    }

    static async listOrders(filters: {
        tenantId: string;
        branchId?: string;
        status?: string;
        /** true = money received (dates then mean when it was received), false = still to pay. */
        paid?: boolean;
        startDate?: Date;
        endDate?: Date;
    }) {

        const orders = await prisma.order.findMany({
            where: {
                tenantId: filters.tenantId,
                ...(filters.branchId && { branchId: filters.branchId }),
                ...(filters.status && { status: filters.status as any }),
                ...(filters.paid !== undefined && { paidAt: filters.paid ? { not: null } : null }),
                ...((filters.startDate || filters.endDate) && {
                    [filters.paid ? 'paidAt' : 'createdAt']: {
                        ...(filters.startDate && { gte: filters.startDate }),
                        ...(filters.endDate && { lte: filters.endDate }),
                    },
                }),
            },
            include: {
                orderItems: {
                    include: {
                        menuItem: true,
                    },
                },
                branch: true,
                table: true,
            },
            orderBy: { createdAt: 'desc' },
        });

        return orders;
    }

    static async listOrdersByDevice(deviceId: string) {

        const orders = await prisma.order.findMany({
            where: { deviceId },
            include: {
                orderItems: { include: { menuItem: true } },
                branch: true,
                table: true,
            },
            orderBy: { createdAt: 'desc' },
        });

        return orders;
    }

    static async updateOrderStatus(
        id: string,
        status: 'PREPARING' | 'READY' | 'COMPLETED' | 'CANCELLED' | 'CANCELLATION_PENDING',
        completedBy?: string,
        tenantId?: string,
        branchIds?: string[]
    ) {
        const existing = await prisma.order.findFirst({
            where: {
                id,
                ...(tenantId ? { tenantId } : {}),
                ...(branchIds && branchIds.length > 0 ? { branchId: { in: branchIds } } : {}),
            },
            select: { id: true, status: true },
        });

        if (!existing) {
            throw new Error('Order not found');
        }

        const isTerminal = existing.status === 'COMPLETED' || existing.status === 'CANCELLED';
        if (isTerminal && existing.status !== status) {
            throw new Error('Completed or cancelled orders cannot be updated');
        }

        if (status === 'CANCELLED') {
            return this.requestCancellation(id, completedBy, tenantId, branchIds);
        }

        const order = await prisma.$transaction(
            async (tx) => {
                // Only an open order changes, so completing one twice cannot take its stock twice.
                const { count } = await tx.order.updateMany({
                    where: { id: existing.id, status: { notIn: ['COMPLETED', 'CANCELLED'] } },
                    data: {
                        status,
                        ...(status === 'COMPLETED' && {
                            completedAt: new Date(),
                            completedBy,
                        }),
                        ...(status !== 'CANCELLATION_PENDING' && {
                            cancellationRequestedAt: null,
                            cancellationRequestedBy: null,
                            cancellationExpiresAt: null,
                            cancellationPreviousStatus: null,
                            cancellationFinalizedAt: null,
                        }),
                    },
                });
                if (count > 0 && status === 'COMPLETED') await deductOrderStock(tx, existing.id);

                const updated = await tx.order.findUniqueOrThrow({
                    where: { id: existing.id },
                    include: {
                        orderItems: {
                            include: {
                                menuItem: true,
                            },
                        },
                        branch: true,
                        table: true,
                    },
                });
                if (updated.status !== status) throw new Error('Completed or cancelled orders cannot be updated');
                return updated;
            },
            { maxWait: 10_000, timeout: 15_000 }
        );

        if (status === 'COMPLETED') syncBooksSoon(order.tenantId);
        return order;
    }

    /**
     * Cancels an order immediately. Cancellation is a terminal action in this
     * product (the staff/admin UI confirms "Mark this order as cancelled?"), so
     * there is no pending/undo state — an order goes straight to CANCELLED.
     */
    static async requestCancellation(
        orderId: string,
        userId?: string,
        tenantId?: string,
        branchIds?: string[]
    ) {
        const existing = await prisma.order.findFirst({
            where: {
                id: orderId,
                ...(tenantId ? { tenantId } : {}),
                ...(branchIds && branchIds.length > 0 ? { branchId: { in: branchIds } } : {}),
            },
            select: { status: true, paidAt: true },
        });

        if (!existing) {
            throw new Error('Order not found');
        }

        if (existing.status === 'CANCELLED') {
            throw new Error('Order already cancelled');
        }

        if (existing.paidAt) {
            throw new Error('This order is already paid. Undo the payment first, then cancel it.');
        }

        const now = new Date();

        return prisma.order.update({
            where: { id: orderId, paidAt: null },
            data: {
                status: 'CANCELLED',
                cancellationRequestedAt: now,
                cancellationRequestedBy: userId,
                cancellationPreviousStatus: existing.status as any,
                cancellationFinalizedAt: now,
            },
            include: {
                orderItems: { include: { menuItem: true } },
                branch: true,
                table: true,
            },
        });
    }

    /** Served orders first, since those customers may be about to leave. */
    static async listUnpaidOrders(branchId: string, tenantId: string) {
        const orders = await prisma.order.findMany({
            where: { branchId, tenantId, paidAt: null, status: { not: 'CANCELLED' } },
            include: { orderItems: { include: { menuItem: true } }, table: true },
            orderBy: { createdAt: 'asc' },
        });
        return orders.sort((a, b) => Number(b.status === 'COMPLETED') - Number(a.status === 'COMPLETED'));
    }

    /**
     * The orders that share one bill with this one: everything still unpaid at the same table, or,
     * once paid, what was paid together. An order without a table is a bill of its own.
     */
    static async billOrders(id: string, scope: { tenantId: string; branchIds?: string[] }) {
        const include = { orderItems: { include: { menuItem: { include: { branch: true } } } }, branch: true, table: true };
        const where = { tenantId: scope.tenantId, ...(scope.branchIds && { branchId: { in: scope.branchIds } }) };
        const order = await prisma.order.findFirst({ where: { ...where, id }, include });
        if (!order) throw new Error('Order not found');
        if (!order.tableId || order.status === 'CANCELLED') return [order];
        return prisma.order.findMany({
            where: { ...where, tableId: order.tableId, paidAt: order.paidAt, status: { not: 'CANCELLED' } },
            include,
            orderBy: { createdAt: 'asc' },
        });
    }

    /** Orders chosen for one bill. All must exist, be in one branch and be within reach of this person. */
    static async ordersForBill(ids: unknown, scope: { tenantId: string; branchIds?: string[] }) {
        if (!Array.isArray(ids) || ids.length === 0 || ids.length > 100 || !ids.every((id) => typeof id === 'string')) throw new Error('Choose the orders to pay');
        const unique = [...new Set(ids as string[])];
        const orders = await prisma.order.findMany({
            where: { id: { in: unique }, tenantId: scope.tenantId, ...(scope.branchIds && { branchId: { in: scope.branchIds } }) },
            include: { orderItems: { include: { menuItem: { include: { branch: true } } } }, branch: true, table: true },
            orderBy: { createdAt: 'asc' },
        });
        if (orders.length !== unique.length) throw new Error('Order not found');
        if (new Set(orders.map((order) => order.branchId)).size > 1) throw new Error('These orders are from different branches');
        return orders;
    }

    /** What an order costs with this discount; undefined keeps the discount it already has. */
    static withDiscount<T extends { subtotalAmount: unknown; totalAmount: unknown; discountPercentage: unknown; discountAmount: unknown }>(order: T, percent?: number) {
        const subtotalAmount = Number(order.subtotalAmount);
        if (percent === undefined)
            return { subtotalAmount, totalAmount: Number(order.totalAmount), discountPercentage: Number(order.discountPercentage), discountAmount: Number(order.discountAmount) };
        const discountPercentage = normalizeDiscountPercentage(percent);
        const discountAmount = roundCurrency(subtotalAmount * (discountPercentage / 100));
        return { subtotalAmount, discountPercentage, discountAmount, totalAmount: roundCurrency(Math.max(subtotalAmount - discountAmount, 0)) };
    }

    /** An order's amounts and dishes, as the stamp card reward needs them. */
    static billOrder(order: Awaited<ReturnType<typeof OrderService.ordersForBill>>[number], percent?: number): BillOrder {
        return {
            id: order.id,
            ...this.withDiscount(order, percent),
            lines: order.orderItems.map((item) => ({ name: item.menuItem.name, price: Number(item.price) })),
        };
    }

    /** What each order of a bill costs, with the coupon if there is a code, else with the staff discount. */
    static async priceBill(
        orders: Awaited<ReturnType<typeof OrderService.ordersForBill>>,
        discount: { discountPercentage?: number; offerCode?: unknown },
        tx?: Prisma.TransactionClient
    ) {
        if (!discount.offerCode) return { orders: orders.map((order) => this.billOrder(order, discount.discountPercentage)), offer: null, shares: orders.map(() => 0) };
        const [{ tenantId, branchId }] = orders;
        return priceOffer(discount.offerCode, { tenantId, branchId, orders: orders.map((order) => this.billOrder(order, 0)) }, tx);
    }

    /**
     * Undoes a payment with stamps or a coupon. The whole bill goes back to unpaid, because its reward,
     * its stamp and its coupon belong to all of its orders together.
     */
    private static async undoWholeBill(bill: Prisma.OrderWhereInput, eventId: string | null, tenantId: string) {
        await prisma.$transaction(
            async (tx) => {
                if (eventId) await LoyaltyService.undoBill(tx, tenantId, eventId);
                const orders = await tx.order.findMany({ where: { ...bill, tenantId, paidAt: bill.paidAt ?? { not: null } } });
                for (const order of orders) {
                    const extra = Number(order.rewardAmount) + Number(order.offerAmount);
                    const { count } = await tx.order.updateMany({
                        where: { id: order.id, paidAt: order.paidAt, loyaltyEventId: order.loyaltyEventId, offerCode: order.offerCode },
                        data: {
                            paidAt: null,
                            paidBy: null,
                            loyaltyEventId: null,
                            rewardAmount: 0,
                            offerId: null,
                            offerCode: null,
                            offerAmount: 0,
                            discountAmount: roundCurrency(Number(order.discountAmount) - extra),
                            totalAmount: roundCurrency(Number(order.totalAmount) + extra),
                        },
                    });
                    if (count === 0) throw new Error('This payment was just undone by someone else');
                }
            },
            { maxWait: 10_000, timeout: 20_000 }
        );
    }

    /** Takes one payment, with one discount, for several orders. Either all of them are paid or none. */
    static async payBill(
        ids: unknown,
        payment: { method: PaymentMethod; userId: string; discountPercentage?: number; offerCode?: unknown; loyalty?: { phone: unknown; name?: unknown; useReward?: boolean } },
        scope: { tenantId: string; branchIds?: string[] }
    ) {
        const orders = await this.ordersForBill(ids, scope);
        const paidAt = new Date();
        await prisma.$transaction(
            async (tx) => {
                // Read inside the payment, so a coupon that was just switched off or changed is not used.
                const { orders: amounts, offer, shares } = await this.priceBill(orders, payment, tx);
                const stamps = payment.loyalty ? await LoyaltyService.settleBill(tx, scope.tenantId, payment.loyalty, amounts, payment.userId) : null;
                for (const [index, order] of orders.entries()) {
                    const { discountPercentage } = amounts[index]!;
                    const reward = stamps?.shares[index] ?? 0;
                    // The conditions are in the update itself, so two people cannot take the same payment twice.
                    const { count } = await tx.order.updateMany({
                        where: { id: order.id, tenantId: scope.tenantId, paidAt: null, status: { not: 'CANCELLED' } },
                        data: {
                            paidAt,
                            paidBy: payment.userId,
                            paymentMethod: payment.method,
                            discountPercentage,
                            discountAmount: roundCurrency(amounts[index]!.discountAmount + reward),
                            totalAmount: roundCurrency(amounts[index]!.totalAmount - reward),
                            rewardAmount: reward,
                            offerId: offer?.id ?? null,
                            offerCode: offer?.code ?? null,
                            offerAmount: shares[index]!,
                            loyaltyEventId: stamps?.eventId ?? null,
                            ...(stamps?.phone && !order.customerPhone && { customerPhone: stamps.phone }),
                            ...(stamps?.name && !order.customerName && { customerName: stamps.name }),
                        },
                    });
                    if (count === 0) throw new Error('Part of this bill was already paid or cancelled. Open it again.');
                }
            },
            { maxWait: 10_000, timeout: 20_000 }
        );
        syncBooksSoon(scope.tenantId);
        return this.ordersForBill(ids, scope);
    }

    /** Records (or undoes, with no method) that the money for an order was received. */
    static async setPayment(
        id: string,
        payment: { method: PaymentMethod; userId: string } | null,
        scope: { tenantId: string; branchIds?: string[] }
    ) {
        const where = { id, tenantId: scope.tenantId, ...(scope.branchIds && { branchId: { in: scope.branchIds } }) };
        if (!payment) {
            const paid = await prisma.order.findFirst({ where: { ...where, paidAt: { not: null } }, select: { branchId: true, paidAt: true, loyaltyEventId: true, offerCode: true } });
            if (paid?.loyaltyEventId || paid?.offerCode) {
                // Orders of one bill share the stamps, or else the coupon and the moment they were paid.
                const { branchId, paidAt, loyaltyEventId, offerCode } = paid;
                await this.undoWholeBill(loyaltyEventId ? { loyaltyEventId } : { branchId, paidAt, offerCode }, loyaltyEventId, scope.tenantId);
                syncBooksSoon(scope.tenantId);
                return prisma.order.findFirstOrThrow({ where, include: { orderItems: { include: { menuItem: true } }, branch: true, table: true } });
            }
        }
        // The conditions are in the update itself, so two people cannot record the same payment twice.
        const { count } = await prisma.order.updateMany({
            where: { ...where, ...(payment ? { paidAt: null, status: { not: 'CANCELLED' } } : { paidAt: { not: null } }) },
            data: payment
                ? { paidAt: new Date(), paidBy: payment.userId, paymentMethod: payment.method }
                : { paidAt: null, paidBy: null },
        });
        const order = await prisma.order.findFirst({
            where,
            include: { orderItems: { include: { menuItem: true } }, branch: true, table: true },
        });
        if (!order) throw new Error('Order not found');
        if (count === 0) {
            if (!payment) throw new Error('This order is not marked as paid');
            throw new Error(order.paidAt ? 'This order is already paid' : 'A cancelled order cannot be paid');
        }
        syncBooksSoon(scope.tenantId);
        return order;
    }
}
