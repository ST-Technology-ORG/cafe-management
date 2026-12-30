import { Prisma } from '@prisma/client';
import prisma from '../../config/database';
import { hasFeature } from '../../utils/features';
import { businessDay, today } from '../accounting/accounting.common';
import { BillOrder, spreadReward } from '../loyalty/loyalty.service';

const paisa = (value: unknown) => Math.round(Number(value) * 100);
const rupees = (value: unknown) => `Rs. ${Number(value).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
/** "5 Jan 2027" for the start of a day in Nepal or in UTC, whichever way it was saved. */
const dayText = (date: Date) => new Date(`${businessDay(date)}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

export interface AppliedOffer {
    id: string;
    code: string;
    name: string;
    /** Off the whole bill, in rupees. */
    amount: number;
}

/**
 * Works out a coupon for one bill, or says why it cannot be used. The offer must belong to the bill's branch.
 * It is the only discount on the bill: a percentage given by staff does not come on top of it.
 */
export const priceOffer = async (rawCode: unknown, bill: { tenantId: string; branchId: string; orders: BillOrder[] }, tx: Prisma.TransactionClient = prisma) => {
    const code = typeof rawCode === 'string' ? rawCode.trim().toUpperCase() : '';
    if (!code) throw new Error('Enter the coupon code');
    if (!(await hasFeature(bill.tenantId, 'offers', tx))) throw new Error('Coupons are not in your plan');
    const offer = await tx.offer.findFirst({ where: { tenantId: bill.tenantId, branchId: bill.branchId, code: { equals: code, mode: 'insensitive' } } });
    if (!offer) throw new Error('There is no coupon with this code at this branch');
    if (!offer.isActive) throw new Error('This coupon is switched off');
    if (offer.startsAt && businessDay(offer.startsAt) > today()) throw new Error(`This coupon starts on ${dayText(offer.startsAt)}`);
    if (offer.endsAt && businessDay(offer.endsAt) < today()) throw new Error(`This coupon ended on ${dayText(offer.endsAt)}`);

    const subtotal = bill.orders.reduce((sum, order) => sum + paisa(order.subtotalAmount), 0);
    if (subtotal < paisa(offer.minOrder)) throw new Error(`This coupon is for bills from ${rupees(offer.minOrder)}. This one is ${rupees(subtotal / 100)}`);
    const off = Math.min(offer.type === 'FIXED' ? paisa(offer.value) : Math.round((subtotal * Number(offer.value)) / 100), subtotal);
    if (off <= 0) throw new Error('There is nothing to take off this bill');

    const full = bill.orders.map((order) => ({ ...order, discountPercentage: 0, discountAmount: 0, totalAmount: order.subtotalAmount }));
    const shares = spreadReward(full, off / 100);
    const applied: AppliedOffer = { id: offer.id, code: offer.code, name: offer.name, amount: off / 100 };
    return {
        offer: applied,
        shares,
        orders: full.map((order, index) => ({ ...order, discountAmount: shares[index]!, totalAmount: (paisa(order.subtotalAmount) - paisa(shares[index])) / 100 })),
    };
};
