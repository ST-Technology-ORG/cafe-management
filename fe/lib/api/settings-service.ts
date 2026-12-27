import apiClient from './api-client';

export type Permission =
    | 'takePayments' | 'discounts' | 'cancelOrders' | 'undoPayments' | 'loyalty' | 'menu'
    | 'stock' | 'reports' | 'accounting' | 'staff' | 'printing';
export type StaffRole = 'MANAGER' | 'EMPLOYEE';

export interface PrintSettings {
    paperWidth: number;
    /** Empty means the usual one is printed. */
    billName: string | null;
    billAddress: string | null;
    billPhone: string | null;
    billFooter: string | null;
    billShowLogo: boolean;
    billShowCustomer: boolean;
    billShowQr: boolean;
    billAutoPrint: boolean;
    billCopies: number;
    kotAutoPrint: boolean;
    kotLargeText: boolean;
    kotShowCustomer: boolean;
    kotCopies: number;
    usual: { billName: string; billAddress: string; billFooter: string };
    logoUrl: string | null;
}

export interface RolesView {
    permissions: { key: Permission; roles: StaffRole[] }[];
    allowed: Record<StaffRole, Permission[]>;
}

export interface Activity {
    id: string;
    area: string;
    summary: string;
    userName: string;
    branch: string | null;
    createdAt: string;
}

export const settingsService = {
    async printing(branchId: string): Promise<PrintSettings> {
        return (await apiClient.get<PrintSettings>('/settings/printing', { params: { branchId } })).data;
    },
    async savePrinting(branchId: string, data: Partial<PrintSettings>): Promise<PrintSettings> {
        return (await apiClient.put<PrintSettings>('/settings/printing', { ...data, branchId })).data;
    },
    async roles(): Promise<RolesView> {
        return (await apiClient.get<RolesView>('/settings/roles')).data;
    },
    async setPermission(role: StaffRole, permission: Permission, allowed: boolean): Promise<RolesView> {
        return (await apiClient.put<RolesView>('/settings/roles', { role, permission, allowed })).data;
    },
    async activity(filters: { area?: string; search?: string; from?: string; page?: number }): Promise<{ rows: Activity[]; more: boolean }> {
        return (await apiClient.get('/settings/activity', { params: filters })).data;
    },
};
