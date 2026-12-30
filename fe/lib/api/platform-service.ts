import type { User } from '../types';
import apiClient from './api-client';

export interface Plan {
    id: string;
    slug: string;
    name: string;
    /** null means no limit. */
    branchesLimit: number | null;
    seatsLimit: number | null;
    menuItemsLimit: number | null;
    /** Questions and menu photos in a month. */
    aiMonthlyLimit: number | null;
    /** null means not sold for that period. */
    monthlyPrice: number | null;
    yearlyPrice: number | null;
    isActive: boolean;
    /** Keys of what is included; see utils/features. */
    features: string[];
    /** How many cafes are on it. */
    cafes?: number;
}
export type PlanInput = Record<'name' | 'branchesLimit' | 'seatsLimit' | 'menuItemsLimit' | 'aiMonthlyLimit' | 'monthlyPrice' | 'yearlyPrice', string> & { isActive: boolean; features: string[] };

export type BillingState = 'NONE' | 'FREE' | 'TRIAL' | 'PAID' | 'DUE_SOON' | 'GRACE' | 'OVERDUE';
export interface Billing {
    state: BillingState;
    dueAt: string | null;
    /** Until the due date; negative once it has passed. */
    days: number | null;
    isTrial: boolean;
}
export interface Usage {
    branches: number;
    seats: number;
    menuItems: number;
}

export interface Cafe {
    id: string;
    name: string;
    createdAt: string;
    suspendedAt: string | null;
    suspendReason: string | null;
    requestedPlanId: string | null;
    plan: Plan | null;
    billing: Billing;
    owner: { name: string; email: string } | null;
    usage: Usage;
    recentSales: number;
    recentOrders: number;
    lastOrderAt: string | null;
}

export interface Payment {
    id: string;
    planName: string;
    amount: number;
    method: string;
    months: number;
    reference: string | null;
    paidOn: string;
    periodStart: string;
    periodEnd: string;
}
export interface RecordedPayment extends Payment {
    note: string | null;
    recordedBy: string;
    voidedAt: string | null;
    voidReason: string | null;
}
export interface PaymentInput {
    amount: string;
    months: number;
    method: string;
    paidOn: string;
    reference: string;
    note: string;
    /** One for each form that is opened, so sending it twice counts once. */
    requestKey: string;
}

export interface CafeDetail extends Cafe {
    branches: { id: string; name: string; location: string }[];
    people: { id: string; name: string; email: string; role: string }[];
    subscriptions: { id: string; status: string; startedAt: string; cancelledAt: string | null; plan: { name: string } }[];
    /** null for staff who may not see money. */
    payments: RecordedPayment[] | null;
    /** 'YYYY-MM-DD': where the time bought by the next payment begins. */
    nextPeriodStart: string;
}

export interface CafeList {
    rows: Cafe[];
    page: number;
    pages: number;
    stats: { total: number; active: number; suspended: number; recent: number };
}

export interface PlatformActivity {
    id: string;
    action: string;
    summary: string;
    userName: string;
    tenantId: string | null;
    tenantName: string | null;
    createdAt: string;
}

interface Brief {
    id: string;
    name: string;
    owner: string | null;
}
export interface Insights {
    months: { month: string; cafes: number; income: number | null }[];
    /** null, like every income, for staff who may not see money. */
    monthlyValue: number | null;
    paying: number;
    trials: number;
    totalCafes: number;
    totalSales: number;
    totalOrders: number;
    topCafes: { id: string; name: string; sales: number; orders: number }[];
    overdue: (Brief & Billing)[];
    dueSoon: (Brief & Billing)[];
    planRequests: (Brief & { from: string | null; to: string; at: string })[];
    atRisk: (Brief & { reason: 'QUIET' | 'NO_MENU' | 'NO_ORDERS'; days: number })[];
    nearLimit: (Brief & { plan: string; near: { what: keyof Usage; used: number; limit: number }[] })[];
}

export interface Announcement {
    id: string;
    message: string;
    tone: 'INFO' | 'WARNING';
    startsAt: string;
    endsAt: string | null;
    createdBy: string;
    everyone: boolean;
    cafes: string[];
}

export interface PlatformSettings {
    trialDays: number;
    graceDays: number;
    reminderDays: number;
    autoSuspend: boolean;
    requireTwoFactor: boolean;
    supportContact: string | null;
}
export type PlatformPermission = 'support' | 'billing' | 'plans' | 'cafes' | 'announcements';
export interface Access {
    role: 'OWNER' | 'SUPPORT';
    permissions: PlatformPermission[];
}
/** Asked again before giving someone access to every cafe. */
export interface Proof {
    password: string;
    code: string;
}
export interface Admin extends Access {
    id: string;
    name: string;
    email: string;
    twoFactor: boolean;
    createdAt: string;
    lastSignIn: string | null;
}
export interface Security {
    enabled: boolean;
    since: string | null;
    recoveryCodesLeft: number;
}

/** What a cafe's owner sees of their own plan. */
export interface OwnBilling {
    plan: Plan | null;
    billing: Billing;
    usage: Usage;
    requestedPlanId: string | null;
    graceDays: number;
    supportContact: string | null;
    plans: Plan[];
    payments: Payment[];
}
export interface CafeNotices {
    announcements: { id: string; message: string; tone: 'INFO' | 'WARNING' }[];
    billing: (Billing & { supportContact: string | null }) | null;
}

const get = async <T>(url: string, params?: object) => (await apiClient.get<T>(url, { params })).data;
const post = async <T>(url: string, body: object = {}) => (await apiClient.post<T>(url, body)).data;
const put = async <T>(url: string, body: object) => (await apiClient.put<T>(url, body)).data;
const remove = async <T>(url: string) => (await apiClient.delete<T>(url)).data;
const cafe = (id: string) => `/platform/cafes/${id}`;

export const platformService = {
    insights: () => get<Insights>('/platform/insights'),
    activity: (filters: { cafeId?: string; page?: number }) => get<{ rows: PlatformActivity[]; more: boolean }>('/platform/activity', filters),

    cafes: (filters: { search?: string; status?: string; page?: number }) => get<CafeList>('/platform/cafes', filters),
    cafe: (id: string) => get<CafeDetail>(cafe(id)),
    createCafe: (body: { cafeName: string; ownerName: string; email: string; planId: string; dueDate: string }) => post<{ id: string; setupLink: string; emailed: boolean }>('/platform/cafes', body),
    suspend: (id: string, reason: string, unpaid = false) => post<CafeDetail>(`${cafe(id)}/suspend`, { reason, unpaid }),
    reactivate: (id: string) => post<CafeDetail>(`${cafe(id)}/reactivate`),
    changePlan: (id: string, planId: string) => put<CafeDetail>(`${cafe(id)}/plan`, { planId }),
    dismissPlanRequest: (id: string) => remove<CafeDetail>(`${cafe(id)}/plan-request`),
    setDueDate: (id: string, dueDate: string) => put<CafeDetail>(`${cafe(id)}/due-date`, { dueDate }),
    recordPayment: (id: string, body: PaymentInput) => post<CafeDetail>(`${cafe(id)}/payments`, body),
    voidPayment: (id: string, paymentId: string, reason: string) => post<CafeDetail>(`${cafe(id)}/payments/${paymentId}/void`, { reason }),
    deleteCafe: (id: string, name: string, code: string) => post<void>(`${cafe(id)}/delete`, { name, code }),
    exportCafe: async (id: string) => (await apiClient.get<Blob>(`${cafe(id)}/export`, { responseType: 'blob' })).data,

    sendReset: (id: string, userId: string) => post<void>(`${cafe(id)}/people/${userId}/reset`),
    signOut: (id: string, userId: string) => post<void>(`${cafe(id)}/people/${userId}/sign-out`),
    changeEmail: (id: string, userId: string, email: string) => put<CafeDetail>(`${cafe(id)}/people/${userId}/email`, { email }),
    startView: (id: string) => post<{ token: string; viewSession: string }>(`${cafe(id)}/view`),
    endView: (viewSession: string) => post<void>(`/platform/views/${viewSession}/end`),

    plans: () => get<Plan[]>('/platform/plans'),
    savePlan: (id: string | null, body: PlanInput) => (id ? put<Plan[]>(`/platform/plans/${id}`, body) : post<Plan[]>('/platform/plans', body)),

    announcements: () => get<Announcement[]>('/platform/announcements'),
    announce: (body: { message: string; tone: string; startsAt?: string; endsAt?: string; everyone: boolean; tenantIds: string[] }) => post<Announcement[]>('/platform/announcements', body),
    endAnnouncement: (id: string) => post<Announcement[]>(`/platform/announcements/${id}/end`),

    settings: () => get<PlatformSettings>('/platform/settings'),
    saveSettings: (body: object) => put<PlatformSettings>('/platform/settings', body),
    admins: () => get<Admin[]>('/platform/admins'),
    inviteAdmin: (body: { name: string; email: string } & Access & Proof) => post<{ setupLink: string; emailed: boolean }>('/platform/admins', body),
    setAdminAccess: (id: string, body: Access & Partial<Proof>) => put<Admin[]>(`/platform/admins/${id}/access`, body),
    removeAdmin: (id: string) => remove<Admin[]>(`/platform/admins/${id}`),

    security: () => get<Security>('/platform/security'),
    setupTwoFactor: (password: string) => post<{ secret: string; qr: string }>('/platform/security/setup', { password }),
    enableTwoFactor: (code: string) => post<{ recoveryCodes: string[]; accessToken: string; refreshToken: string; user: User }>('/platform/security/enable', { code }),
    disableTwoFactor: (password: string, code: string) => post<void>('/platform/security/disable', { password, code }),
    renewRecoveryCodes: (code: string) => post<{ recoveryCodes: string[] }>('/platform/security/recovery-codes', { code }),

    notices: () => get<CafeNotices>('/cafe/notices'),
    ownBilling: () => get<OwnBilling>('/cafe/billing'),
    requestPlan: (planId: string) => post<OwnBilling>('/cafe/billing/plan-request', { planId }),
};
