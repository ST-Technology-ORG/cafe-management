import axios from 'axios';
import { Order, PaymentMethod } from '../types';
import apiClient from './api-client';
import { API_BASE_URL } from './base-url';
import type { BillLoyalty } from './loyalty-service';
import { normalizeOrder } from './order-service';

export interface PaymentQr {
    /** Image of the QR; null when the order is paid or the branch has no payment QR. */
    qr: string | null;
    amount: number;
    remark: string;
    merchantName: string | null;
}

export interface AppliedOffer {
    id: string;
    code: string;
    name: string;
    /** Off the whole bill. */
    amount: number;
}

/** What changes the price of a bill. A coupon takes the place of the discount. */
export interface BillOptions {
    /** Without one, orders keep the discount they already have. */
    discountPercentage?: number;
    offerCode?: string;
    loyalty?: BillLoyalty;
}

export const paymentService = {
    /** Orders whose money has not been received, served ones first. */
    async unpaid(branchId: string): Promise<Order[]> {
        const response = await apiClient.get<Order[]>('/staff/orders/unpaid', { params: { branchId } });
        return response.data.map(normalizeOrder);
    },

    async record(orderId: string, method: PaymentMethod): Promise<Order> {
        return normalizeOrder((await apiClient.put<Order>(`/staff/orders/${orderId}/payment`, { method })).data);
    },

    /** Every order on the same bill as this one: at a table, all that is not paid yet. */
    async billOrders(orderId: string): Promise<Order[]> {
        return (await apiClient.get<Order[]>(`/staff/orders/${orderId}/bill-orders`)).data.map(normalizeOrder);
    },

    /** One payment for the whole bill. */
    async payBill(orderIds: string[], method: PaymentMethod, options: BillOptions = {}): Promise<Order[]> {
        return (await apiClient.post<Order[]>('/staff/bills/payment', { orderIds, method, ...options })).data.map(normalizeOrder);
    },

    async billPdf(orderIds: string[], options: BillOptions = {}): Promise<Blob> {
        return (await apiClient.post('/staff/bills/print', { orderIds, ...options }, { responseType: 'blob' })).data;
    },

    /** What a coupon takes off these orders. Fails with the reason when it cannot be used. */
    async checkOffer(orderIds: string[], offerCode: string): Promise<AppliedOffer> {
        return (await apiClient.post<AppliedOffer>('/staff/bills/offer', { orderIds, offerCode })).data;
    },

    async undo(orderId: string): Promise<Order> {
        return normalizeOrder((await apiClient.delete<Order>(`/staff/orders/${orderId}/payment`)).data);
    },

    /** Works without signing in, so customers can pay from their own phone. */
    async orderQr(orderId: string): Promise<PaymentQr> {
        return (await axios.get<PaymentQr>(`${API_BASE_URL}/orders/${orderId}/payment-qr`)).data;
    },

    async customQr(branchId: string, amount: number, remark: string): Promise<PaymentQr> {
        return (await apiClient.post<PaymentQr>('/staff/payment-qr', { branchId, amount, remark })).data;
    },

    /** Checks a counter QR without saving it, and returns a Rs. 1 test QR made from it. */
    async checkMerchantQr(payload: string): Promise<PaymentQr> {
        return (await apiClient.post<PaymentQr>('/admin/payment-qr/check', { payload })).data;
    },

    /** Saves the text read from the cafe's counter QR; null removes it. */
    async setMerchantQr(branchId: string, payload: string | null): Promise<{ merchantName: string | null }> {
        return (await apiClient.put(`/admin/branches/${branchId}/payment-qr`, { payload })).data;
    },
};
