import { Response, NextFunction } from 'express';
import prisma from '../config/database';
import { AuthRequest } from '../middleware/auth';

export type StaffRole = 'MANAGER' | 'EMPLOYEE';

/** What the owner can switch on or off. `on` = who may do it until the owner changes it; a role missing from `on` and `off` never can. */
export const PERMISSIONS = {
    takePayments: { on: ['MANAGER', 'EMPLOYEE'], off: [] },
    discounts: { on: ['MANAGER', 'EMPLOYEE'], off: [] },
    cancelOrders: { on: ['MANAGER', 'EMPLOYEE'], off: [] },
    undoPayments: { on: ['MANAGER'], off: ['EMPLOYEE'] },
    loyalty: { on: ['MANAGER'], off: [] },
    menu: { on: ['MANAGER'], off: [] },
    stock: { on: ['MANAGER'], off: [] },
    reports: { on: ['MANAGER'], off: [] },
    accounting: { on: ['MANAGER'], off: [] },
    staff: { on: ['MANAGER'], off: [] },
    printing: { on: ['MANAGER'], off: [] },
} satisfies Record<string, { on: StaffRole[]; off: StaffRole[] }>;

export type Permission = keyof typeof PERMISSIONS;
export const PERMISSION_KEYS = Object.keys(PERMISSIONS) as Permission[];
export const STAFF_ROLES: StaffRole[] = ['MANAGER', 'EMPLOYEE'];

export const canHave = (role: StaffRole, key: Permission) =>
    [...PERMISSIONS[key].on, ...PERMISSIONS[key].off].some((entry) => entry === role);

type Changes = { role: string; permission: string; allowed: boolean }[];

/** Every permission this role has, given what the owner changed. Owners have all of them. */
export const permissionsOf = (role: string, changes: Changes): Permission[] => {
    if (role === 'ADMIN' || role === 'SUPER_ADMIN') return PERMISSION_KEYS;
    if (role !== 'MANAGER' && role !== 'EMPLOYEE') return [];
    return PERMISSION_KEYS.filter((key) => {
        if (!canHave(role, key)) return false;
        return changes.find((change) => change.role === role && change.permission === key)?.allowed ?? PERMISSIONS[key].on.some((entry) => entry === role);
    });
};

// Checked on many requests, so the answer is kept for a moment. Saving clears it.
const KEEP_MS = 15_000;
const cache = new Map<string, { until: number; changes: Changes }>();
export const forgetPermissions = (tenantId: string) => cache.delete(tenantId);

export const permissionChanges = async (tenantId: string): Promise<Changes> => {
    const known = cache.get(tenantId);
    if (known && known.until > Date.now()) return known.changes;
    const changes = await prisma.permissionChange.findMany({ where: { tenantId } });
    if (cache.size > 1000) cache.clear();
    cache.set(tenantId, { until: Date.now() + KEEP_MS, changes });
    return changes;
};

export const can = async (user: AuthRequest['user'], ...anyOf: Permission[]) => {
    if (!user?.tenantId) return false;
    if (user.role === 'ADMIN' || user.role === 'SUPER_ADMIN') return true;
    const allowed = permissionsOf(user.role, await permissionChanges(user.tenantId));
    return anyOf.some((key) => allowed.includes(key));
};

export const NOT_ALLOWED = 'Your role is not allowed to do this. Ask the owner to change it in Settings.';

/** Lets the request through when this person's role has at least one of these permissions. */
export const requirePermission =
    (...anyOf: Permission[]) =>
    async (req: AuthRequest, res: Response, next: NextFunction) => {
        try {
            if (await can(req.user, ...anyOf)) return next();
            res.status(403).json({ error: NOT_ALLOWED });
        } catch (error) {
            next(error);
        }
    };
