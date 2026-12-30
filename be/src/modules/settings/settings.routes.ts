import { Response, Router } from 'express';
import { Prisma } from '@prisma/client';
import prisma from '../../config/database';
import { authenticate, AuthRequest } from '../../middleware/auth';
import { requireRole } from '../../middleware/rbac';
import { ACTIVITY_AREAS, logged } from '../../utils/activity';
import { safeErrorMessage } from '../../utils/errors';
import { requireFeature } from '../../utils/features';
import { canHave, forgetPermissions, Permission, PERMISSION_KEYS, permissionChanges, permissionsOf, requirePermission, STAFF_ROLES, StaffRole } from '../../utils/permissions';
import { getPrintSettings, savePrintSettings } from './print-settings';

const router: Router = Router();
router.use(authenticate);
router.use(requireRole('ADMIN', 'MANAGER', 'EMPLOYEE', 'SUPER_ADMIN'));
const ownerOnly = requireRole('ADMIN', 'SUPER_ADMIN');

const handle = (action: (tenantId: string, req: AuthRequest) => Promise<unknown>) => async (req: AuthRequest, res: Response) => {
    try {
        if (!req.user?.tenantId) return res.status(400).json({ error: 'Tenant context missing' });
        res.json(await action(req.user.tenantId, req));
    } catch (error) {
        res.status(400).json({ error: safeErrorMessage(error, 'Something went wrong') });
    }
};

const branchFrom = (req: AuthRequest, value: unknown) => {
    if (typeof value !== 'string' || !value) throw new Error('Select a branch first');
    const isOwner = req.user?.role === 'ADMIN' || req.user?.role === 'SUPER_ADMIN';
    if (!isOwner && !req.user?.branchIds?.includes(value)) throw new Error('Branch not found');
    return value;
};

// ---- Bills, kitchen tickets and the printer ----
// Everyone can read these, because whoever takes an order prints its kitchen ticket.
router.get('/printing', handle((tenantId, req) => getPrintSettings(tenantId, branchFrom(req, req.query.branchId))));
router.put(
    '/printing',
    requirePermission('printing'),
    logged('settings', () => 'Changed the bill and printer settings'),
    handle((tenantId, req) => savePrintSettings(tenantId, branchFrom(req, req.body?.branchId), req.body || {}))
);

// ---- What each role may do ----
export const rolesView = async (tenantId: string) => {
    const changes = await permissionChanges(tenantId);
    return {
        permissions: PERMISSION_KEYS.map((key) => ({ key, roles: STAFF_ROLES.filter((role) => canHave(role, key)) })),
        allowed: Object.fromEntries(STAFF_ROLES.map((role) => [role, permissionsOf(role, changes)])),
    };
};

export const setPermission = async (tenantId: string, role: unknown, permission: unknown, allowed: unknown) => {
    if (!STAFF_ROLES.includes(role as StaffRole)) throw new Error('Choose a role');
    if (!PERMISSION_KEYS.includes(permission as Permission) || !canHave(role as StaffRole, permission as Permission)) throw new Error('This role cannot have that permission');
    if (typeof allowed !== 'boolean') throw new Error('Choose on or off');
    const id = { tenantId, role: role as StaffRole, permission: permission as Permission };
    await prisma.permissionChange.upsert({ where: { tenantId_role_permission: id }, create: { ...id, allowed }, update: { allowed } });
    forgetPermissions(tenantId);
    return rolesView(tenantId);
};

const PERMISSION_NAMES: Record<Permission, string> = {
    takePayments: 'take payments',
    discounts: 'give discounts',
    cancelOrders: 'cancel orders',
    undoPayments: 'undo payments',
    loyalty: 'change stamp cards',
    menu: 'change the menu',
    stock: 'manage stock',
    reports: 'see sales reports',
    accounting: 'use accounting',
    staff: 'manage staff',
    printing: 'change bill and printer settings',
};
const roleName = (role: unknown) => (role === 'MANAGER' ? 'Managers' : 'Staff');

router.get('/roles', ownerOnly, requireFeature('roles'), handle((tenantId) => rolesView(tenantId)));
router.put(
    '/roles',
    ownerOnly,
    requireFeature('roles'),
    logged('settings', ({ body }) => `${roleName(body.role)} ${body.allowed ? 'can now' : 'can no longer'} ${PERMISSION_NAMES[body.permission as Permission]}`),
    handle((tenantId, req) => setPermission(tenantId, req.body?.role, req.body?.permission, req.body?.allowed))
);

// ---- Activity log ----
const PAGE = 50;
const text = (value: unknown) => (typeof value === 'string' && value ? value : undefined);
const day = (value: unknown) => {
    const date = text(value) ? new Date(value as string) : undefined;
    if (date && Number.isNaN(date.getTime())) throw new Error('The date is not valid');
    return date;
};

export const listActivity = async (tenantId: string, query: Record<string, unknown>) => {
    const area = ACTIVITY_AREAS.find((entry) => entry === query.area);
    const search = text(query.search)?.trim().slice(0, 100);
    const page = Math.min(Math.max(Math.trunc(Number(query.page)) || 1, 1), 1000);
    const from = day(query.from);
    const where: Prisma.ActivityLogWhereInput = {
        tenantId,
        ...(area && { area }),
        ...(text(query.userId) && { userId: text(query.userId) }),
        ...(from && { createdAt: { gte: from } }),
        ...(search && { OR: [{ summary: { contains: search, mode: 'insensitive' } }, { userName: { contains: search, mode: 'insensitive' } }] }),
    };
    // One more than a page tells whether there are older ones.
    const rows = await prisma.activityLog.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * PAGE, take: PAGE + 1 });
    const branches = new Map((await prisma.branch.findMany({ where: { tenantId }, select: { id: true, name: true } })).map((branch) => [branch.id, branch.name]));
    return {
        more: rows.length > PAGE,
        rows: rows.slice(0, PAGE).map(({ id, area: kind, summary, userName, createdAt, branchId }) => ({ id, area: kind, summary, userName, createdAt, branch: (branchId && branches.get(branchId)) || null })),
    };
};
router.get('/activity', ownerOnly, requireFeature('activityLog'), handle((tenantId, req) => listActivity(tenantId, req.query)));

export default router;
