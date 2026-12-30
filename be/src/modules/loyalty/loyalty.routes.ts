import { Response, Router } from 'express';
import { authenticate, AuthRequest } from '../../middleware/auth';
import { requireRole } from '../../middleware/rbac';
import { logged } from '../../utils/activity';
import { safeErrorMessage } from '../../utils/errors';
import { requireFeature } from '../../utils/features';
import { requirePermission } from '../../utils/permissions';
import { LoyaltyService } from './loyalty.service';

const router: Router = Router();
router.use(authenticate);
router.use(requireRole('ADMIN', 'MANAGER', 'EMPLOYEE', 'SUPER_ADMIN'));

const handle = (action: (tenantId: string, req: AuthRequest) => Promise<unknown>) => async (req: AuthRequest, res: Response) => {
    try {
        if (!req.user?.tenantId) return res.status(400).json({ error: 'Tenant context missing' });
        res.json(await action(req.user.tenantId, req));
    } catch (error) {
        res.status(400).json({ error: safeErrorMessage(error, 'Something went wrong') });
    }
};
const id = (req: AuthRequest) => String(req.params.id);

// Whoever takes payments needs to know whether stamp cards are on.
router.get('/program', handle((tenantId) => LoyaltyService.program(tenantId)));

router.use(requireFeature('loyalty'), requirePermission('loyalty'));
router.put(
    '/program',
    logged('loyalty', (_req, program) => `Stamp cards ${program.isActive ? 'on' : 'off'}: ${program.stampsNeeded} stamps for ${program.rewardName}`),
    handle((tenantId, req) => LoyaltyService.saveProgram(tenantId, req.body || {}))
);
router.get('/cards', handle((tenantId, req) => LoyaltyService.cards(tenantId, req.query.search)));
router.post(
    '/cards',
    logged('loyalty', (_req, card) => `Opened a stamp card for ${card.name || card.phone}`),
    handle((tenantId, req) => LoyaltyService.openCard(tenantId, req.body || {}))
);
router.get('/cards/:id/history', handle((tenantId, req) => LoyaltyService.history(tenantId, id(req))));
router.post(
    '/cards/:id/stamps',
    logged('loyalty', ({ body }, card) => {
        const stamps = Number(body.stamps);
        return `${stamps > 0 ? 'Added' : 'Took away'} ${Math.abs(stamps)} ${Math.abs(stamps) === 1 ? 'stamp' : 'stamps'} for ${card.name || card.phone}${body.note ? `: ${body.note}` : ''}`;
    }),
    handle((tenantId, req) => LoyaltyService.adjust(tenantId, id(req), req.body || {}, req.user!.id))
);

export default router;
