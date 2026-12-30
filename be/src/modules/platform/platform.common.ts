import { Prisma } from '@prisma/client';
import prisma from '../../config/database';
import { businessDay, DAY_MS } from '../accounting/accounting.common';

/** An error whose message is meant for the person using the page. */
export class PlatformError extends Error {
    constructor(public status: number, message: string, public code?: string) {
        super(message);
    }
}

export type PlatformRole = 'OWNER' | 'SUPPORT';
/** What a super admin can allow a staff member. Looking at cafes needs none; the team, settings, exports and deleting are never on this list. */
export const PLATFORM_PERMISSIONS = ['support', 'billing', 'plans', 'cafes', 'announcements'] as const;
export type PlatformPermission = (typeof PLATFORM_PERMISSIONS)[number];
export interface PlatformAdmin {
    id: string;
    name: string;
    role: PlatformRole;
    permissions?: PlatformPermission[];
}
/** Names saved in the database that no longer exist are dropped. */
export const readPermissions = (saved: string[]) => PLATFORM_PERMISSIONS.filter((key) => saved.includes(key));
export const platformCan = (admin: PlatformAdmin, permission: PlatformPermission) => admin.role === 'OWNER' || Boolean(admin.permissions?.includes(permission));
/** Who the log names when the daily check does something. */
export const AUTOMATIC: PlatformAdmin = { id: 'automatic', name: 'Automatic', role: 'OWNER' };

// The platform's own tenant is not a cafe, so no query here may ever show or change it.
export const CAFES = { isPlatform: false } satisfies Prisma.TenantWhereInput;

export const daysAgo = (days: number) => new Date(Date.now() - days * DAY_MS);

type Tx = Prisma.TransactionClient;
export const logPlatform = (tx: Tx, admin: PlatformAdmin, action: string, summary: string, cafe?: { id: string; name: string }) =>
    tx.platformActivity.create({
        data: { userId: admin.id, userName: admin.name, action, summary: summary.slice(0, 600), tenantId: cafe?.id ?? null, tenantName: cafe?.name ?? null },
    });

const cafeState = {
    id: true, name: true, suspendedAt: true, suspendKind: true, requestedPlanId: true,
    subscriptions: { where: { status: 'ACTIVE' }, orderBy: { createdAt: 'desc' }, take: 1, include: { plan: true } },
} satisfies Prisma.TenantSelect;
type CafeState = Prisma.TenantGetPayload<{ select: typeof cafeState }>;

/** The usual limit of 5 seconds is short for a database that is not on the same machine. */
export const inTransaction = <T>(work: (tx: Tx) => Promise<T>, timeout = 20_000) => prisma.$transaction(work, { maxWait: 20_000, timeout });

/**
 * Runs a change on one cafe with its row locked, and logs it in the same transaction: no change without its line.
 * The lock keeps out other changes like this one, but not the orders the cafe is taking meanwhile.
 */
export const changeCafe = (admin: PlatformAdmin, id: string, action: string, change: (tx: Tx, cafe: CafeState) => Promise<string>) =>
    inTransaction(async (tx) => {
        await tx.$queryRaw`SELECT "id" FROM "Tenant" WHERE "id" = ${id} FOR NO KEY UPDATE`;
        const cafe = await tx.tenant.findFirst({ where: { ...CAFES, id }, select: cafeState });
        if (!cafe) throw new PlatformError(404, 'Cafe not found');
        await logPlatform(tx, admin, action, await change(tx, cafe), cafe);
    });

// ---- Settings ----
export const getSettings = async (tx: Tx = prisma) => {
    const row = await tx.platformSettings.findUnique({ where: { id: 1 } });
    return {
        trialDays: row?.trialDays ?? 14,
        graceDays: row?.graceDays ?? 7,
        reminderDays: row?.reminderDays ?? 7,
        autoSuspend: row?.autoSuspend ?? false,
        requireTwoFactor: row?.requireTwoFactor ?? false,
        supportContact: row?.supportContact ?? null,
    };
};
export type Settings = Awaited<ReturnType<typeof getSettings>>;

// ---- Where a cafe stands with its payments ----
export type BillingState = 'NONE' | 'FREE' | 'TRIAL' | 'PAID' | 'DUE_SOON' | 'GRACE' | 'OVERDUE';
/** Whole Nepal days from today until the due date; negative once it has passed. */
export const daysUntil = (due: Date, now = new Date()) => Math.round((Date.parse(businessDay(due)) - Date.parse(businessDay(now))) / DAY_MS);

export const billingOf = (subscription: { renewsAt: Date | null; isTrial: boolean } | null | undefined, settings: Pick<Settings, 'graceDays' | 'reminderDays'>, now = new Date()) => {
    const due = subscription?.renewsAt ?? null;
    const days = due && daysUntil(due, now);
    const state: BillingState = !subscription
        ? 'NONE'
        : days === null
          ? 'FREE'
          : days <= -settings.graceDays && days <= 0
            ? 'OVERDUE'
            : days <= 0
              ? 'GRACE'
              : subscription.isTrial
                ? 'TRIAL'
                : days <= settings.reminderDays
                  ? 'DUE_SOON'
                  : 'PAID';
    return { state, dueAt: due, days, isTrial: subscription?.isTrial ?? false };
};
