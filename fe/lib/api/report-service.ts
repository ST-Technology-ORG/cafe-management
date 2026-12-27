import apiClient from './api-client';
import { OrderStatus, OrderType, ReportOverview, TopItemReport } from '../types';

interface ReportFilters {
    branchId?: string;
    startDate?: string;
    endDate?: string;
}

/** Amounts are plain numbers in rupees; days and hours are Nepal time. */
export interface Dashboard {
    from: string;
    to: string;
    totals: Record<'sales' | 'orders' | 'completed' | 'cancelled' | 'averageOrder' | 'cancelledValue' | 'discounts' | 'unpaid' | 'itemRevenue', number>;
    previous: Record<'sales' | 'orders' | 'averageOrder' | 'guests', number>;
    byDay: { date: string; sales: number; orders: number; spent: number }[];
    byHour: { hour: number; sales: number; orders: number; guests: number }[];
    byType: { type: OrderType; sales: number; orders: number }[];
    topItems: TopItemReport[];
    topStaff: { id: string; name: string; orders: number; sales: number }[];
    topCustomers: { id: string; name: string; phone: string; orders: number; sales: number }[];
    guests: { total: number; counted: number; dineInOrders: number; now: { orders: number; guests: number }; bookings: number; bookedGuests: number };
    live: Partial<Record<OrderStatus, number>>;
    finance: {
        received: number;
        byMethod: { method: string; orders: number; amount: number }[];
        purchases: number;
        expenses: number;
        byCategory: { category: string; amount: number }[];
        left: number;
        transactions: { id: string; at: string; type: 'Payment' | 'Purchase' | 'Expense'; party: string; detail: string; method: string | null; amount: number }[];
    };
    inventory: {
        items: number;
        value: number;
        out: number;
        lowCount: number;
        low: { id: string; name: string; unit: string; quantity: number; reorderLevel: number }[];
        byCategory: { category: string; items: number; value: number }[];
        purchases: { id: string; name: string; unit: string; quantity: number; supplier: string; at: string; amount: number }[];
    };
}

const normalizeNumber = (value: unknown) => Number(value ?? 0);

const normalizeStatusBreakdown = (statusBreakdown: ReportOverview['statusBreakdown']) => {
    const base: Record<OrderStatus, number> = {
        [OrderStatus.PENDING]: 0,
        [OrderStatus.PREPARING]: 0,
        [OrderStatus.READY]: 0,
        [OrderStatus.COMPLETED]: 0,
        [OrderStatus.CANCELLED]: 0,
        [OrderStatus.CANCELLATION_PENDING]: 0,
    };

    Object.entries(statusBreakdown || {}).forEach(([status, count]) => {
        if (status in base) {
            base[status as OrderStatus] = Number(count);
        }
    });

    return base;
};

export const reportService = {
    /** `from` and `to` are days like 2026-12-28, both included. */
    async getDashboard(params: { branchId?: string; from: string; to: string }): Promise<Dashboard> {
        return (await apiClient.get<Dashboard>('/admin/reports/dashboard', { params })).data;
    },

    async getOverview(filters?: ReportFilters): Promise<ReportOverview> {
        const params = new URLSearchParams();

        if (filters?.branchId) params.append('branchId', filters.branchId);
        if (filters?.startDate) params.append('startDate', filters.startDate);
        if (filters?.endDate) params.append('endDate', filters.endDate);

        const query = params.toString();
        const response = await apiClient.get<ReportOverview>(
            `/admin/reports/overview${query ? `?${query}` : ''}`
        );
        const data = response.data;

        return {
            ...data,
            totals: {
                ...data.totals,
                totalSales: normalizeNumber(data.totals.totalSales),
                netSales: normalizeNumber(data.totals.netSales),
                cancellationLoss: normalizeNumber(data.totals.cancellationLoss),
                totalOrders: normalizeNumber(data.totals.totalOrders),
                completedOrders: normalizeNumber(data.totals.completedOrders),
                cancelledOrders: normalizeNumber(data.totals.cancelledOrders),
                averageOrderValue: normalizeNumber(data.totals.averageOrderValue),
                itemRevenue: normalizeNumber(data.totals.itemRevenue),
            },
            statusBreakdown: normalizeStatusBreakdown(data.statusBreakdown),
            branchBreakdown: data.branchBreakdown.map((branch) => ({
                ...branch,
                totalSales: normalizeNumber(branch.totalSales),
                cancellationLoss: normalizeNumber(branch.cancellationLoss),
                netSales: normalizeNumber(branch.netSales),
                averageOrderValue: normalizeNumber(branch.averageOrderValue),
                totalOrders: normalizeNumber(branch.totalOrders),
                completedOrders: normalizeNumber(branch.completedOrders),
                cancelledOrders: normalizeNumber(branch.cancelledOrders),
            })),
            topItems: data.topItems.map((item) => ({
                ...item,
                quantity: normalizeNumber(item.quantity),
                revenue: normalizeNumber(item.revenue),
            })),
            branchTopItems: data.branchTopItems.map((branch) => ({
                ...branch,
                items: branch.items.map((item) => ({
                    ...item,
                    quantity: normalizeNumber(item.quantity),
                    revenue: normalizeNumber(item.revenue),
                })),
            })),
            dailyTrend: data.dailyTrend.map((point) => ({
                ...point,
                sales: normalizeNumber(point.sales),
                orders: normalizeNumber(point.orders),
            })),
        };
    },
};
