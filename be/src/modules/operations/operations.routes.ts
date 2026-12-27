import { NextFunction, Router, Response } from 'express';
import { Prisma } from '@prisma/client';
import { authenticate, AuthRequest } from '../../middleware/auth';
import { requireRole } from '../../middleware/rbac';
import { ActivityArea, logged, rupees } from '../../utils/activity';
import { Permission, requirePermission } from '../../utils/permissions';
import { OperationsError, OperationsService, Scope } from './operations.service';

const router: Router = Router();
const param = (req: AuthRequest, key: string) => String(req.params[key]);

router.use(authenticate);
router.use(requireRole('ADMIN', 'MANAGER', 'SUPER_ADMIN'));

// Reading is wider than changing: recipes need the stock items, and money owed needs the suppliers.
const NEEDS: Record<string, { change: Permission[]; read?: Permission[]; area: ActivityArea; name: string }> = {
    suppliers: { change: ['stock'], read: ['stock', 'accounting'], area: 'stock', name: 'the supplier' },
    inventory: { change: ['stock'], read: ['stock', 'menu'], area: 'stock', name: 'the stock item' },
    purchases: { change: ['stock'], area: 'stock', name: 'a purchase of' },
    recipes: { change: ['menu'], area: 'menu', name: 'the recipe for' },
    offers: { change: ['menu'], area: 'menu', name: 'the offer' },
    expenses: { change: ['accounting'], area: 'accounting', name: 'the expense' },
};
// Bookings are open to every manager, and unknown names are answered by the service.
const allowed = (kind: 'change' | 'read') => (req: AuthRequest, res: Response, next: NextFunction) => {
    const needs = Object.prototype.hasOwnProperty.call(NEEDS, param(req, 'resource')) ? NEEDS[param(req, 'resource')]! : null;
    return needs ? requirePermission(...(kind === 'read' && needs.read ? needs.read : needs.change))(req, res, next) : next();
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const rowName = (row: any) => row?.inventoryItem?.name ?? row?.menuItem?.name ?? row?.name ?? row?.title ?? row?.customerName ?? '';
const log = (verb: string) => (req: AuthRequest, res: Response, next: NextFunction) => {
    const resource = param(req, 'resource');
    const { area, name } = NEEDS[resource] ?? { area: 'orders' as const, name: 'the booking for' };
    return logged(
        area,
        (_req, answer, before) => {
            const row = answer?.id ? answer : before;
            const amount = resource === 'expenses' && row?.amount ? `, ${rupees(row.amount)}` : resource === 'purchases' && row?.quantity ? `, ${Number(row.quantity)} at ${rupees(row.unitCost)}` : '';
            return `${verb} ${name} ${rowName(row)}${amount}`.trim();
        },
        verb === 'Deleted' ? () => OperationsService.nameOf(resource, req.user!.tenantId!, param(req, 'id')) : undefined
    )(req, res, next);
};

const handle =
    (action: (scope: Scope, req: AuthRequest) => Promise<unknown>, successStatus = 200) =>
    async (req: AuthRequest, res: Response) => {
        try {
            if (!req.user?.tenantId) throw new OperationsError('Tenant context missing');
            const scope: Scope = {
                tenantId: req.user.tenantId,
                allowedBranchIds: req.user.role === 'MANAGER' ? req.user.branchIds || [] : undefined,
            };
            res.status(successStatus).json(await action(scope, req));
        } catch (error) {
            if (error instanceof OperationsError) return res.status(error.status).json({ error: error.message });
            if (error instanceof Prisma.PrismaClientKnownRequestError) {
                if (error.code === 'P2002') return res.status(409).json({ error: 'That already exists' });
                if (error.code === 'P2003')
                    return res.status(409).json({ error: 'This is still used by other records, so it cannot be deleted' });
            }
            console.error(error);
            res.status(500).json({ error: 'Something went wrong' });
        }
    };

const branchQuery = (req: AuthRequest) =>
    typeof req.query.branchId === 'string' && req.query.branchId !== 'all' ? req.query.branchId : undefined;

router.get('/customers', requirePermission('reports', 'loyalty'), handle((scope, req) => OperationsService.customers(scope, branchQuery(req))));
router.get('/low-stock', requirePermission('stock'), handle((scope, req) => OperationsService.lowStock(scope, branchQuery(req))));
router.put(
    '/purchases/:id/status',
    requirePermission('stock'),
    logged('stock', ({ body }, purchase) => `${body.status === 'RECEIVED' ? 'Received' : 'Cancelled'} a purchase of ${rowName(purchase)}`),
    handle((scope, req) => OperationsService.setPurchaseStatus(scope, param(req, 'id'), req.body?.status))
);

router.post('/units/suggest', handle((_scope, req) => OperationsService.suggestUnits(req.body || {})));
router.post(
    '/starter/:kind',
    (req: AuthRequest, res: Response, next: NextFunction) => requirePermission(req.params.kind === 'menu' ? 'menu' : 'stock')(req, res, next),
    logged('menu', (req, answer) => `Added ${answer.added} starter ${req.params.kind === 'menu' ? 'dishes' : 'stock items'}`),
    handle((scope, req) => OperationsService.addStarterData(scope, param(req, 'kind'), req.body?.branchId), 201)
);

router.get('/:resource', allowed('read'), handle((scope, req) => OperationsService.list(param(req, 'resource'), scope, branchQuery(req))));
router.post('/:resource', allowed('change'), log('Added'), handle((scope, req) => OperationsService.create(param(req, 'resource'), scope, req.body || {}), 201));
router.put(
    '/:resource/:id',
    allowed('change'),
    log('Changed'),
    handle((scope, req) => OperationsService.update(param(req, 'resource'), scope, param(req, 'id'), req.body || {}))
);
router.delete('/:resource/:id', allowed('change'), log('Deleted'), handle((scope, req) => OperationsService.remove(param(req, 'resource'), scope, param(req, 'id'))));

export default router;
