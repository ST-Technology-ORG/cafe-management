import { NextFunction, Response, Router } from 'express';
import { authenticate, AuthRequest } from '../../middleware/auth';
import prisma from '../../config/database';
import { TooManyCodes } from '../../utils/two-factor';
import { AccountingError } from '../accounting/accounting.common';
import { changePlan, createPlan, dismissPlanRequest, listPlans, recordPayment, setDueDate, updatePlan, voidPayment } from './billing';
import { getInsights } from './insights';
import { getSettings, PlatformAdmin, PlatformError } from './platform.common';
import { getCafe, listCafes, listPlatformActivity, reactivateCafe, suspendCafe } from './platform.service';
import { deleteCafe, exportCafe } from './removal';
import { changeEmail, createAnnouncement, createCafe, endAnnouncement, endView, listAnnouncements, sendReset, signOutEverywhere, startView } from './support';
import { disableTwoFactor, enableTwoFactor, listAdmins, removeAdmin, renewRecoveryCodes, saveSettings, setAdminRole, setupTwoFactor, twoFactorStatus } from './team';

/**
 * These routes reach every cafe, so the role in the token is not enough: the account is read again on
 * each request, and must belong to the platform tenant that only the create-super-admin script makes.
 */
export const findPlatformAdmin = async (userId: string): Promise<(PlatformAdmin & { twoFactor: boolean }) | null> => {
    const user = await prisma.user.findFirst({
        where: { id: userId, role: 'SUPER_ADMIN', isActive: true, tenant: { isPlatform: true } },
        select: { id: true, name: true, platformRole: true, twoFactorAt: true },
    });
    return user && { id: user.id, name: user.name, role: user.platformRole === 'OWNER' ? 'OWNER' : 'SUPPORT', twoFactor: Boolean(user.twoFactorAt) };
};

const router: Router = Router();
router.use(authenticate);
router.use(async (req: AuthRequest, res: Response, next: NextFunction) => {
    try {
        // A token for looking at one cafe is no key to the others.
        const admin = req.user!.viewSession ? null : await findPlatformAdmin(req.user!.id);
        if (!admin) return res.status(403).json({ error: 'Only platform admins can open this' });
        if (!admin.twoFactor && !req.path.startsWith('/security') && (await getSettings()).requireTwoFactor) {
            return res.status(403).json({ error: 'Turn on two-step sign-in first', code: 'TWO_FACTOR_SETUP' });
        }
        res.locals.admin = admin;
        next();
    } catch (error) {
        next(error);
    }
});

type Action = (admin: PlatformAdmin, req: AuthRequest, res: Response) => Promise<unknown>;
const handle = (action: Action) => async (req: AuthRequest, res: Response, next: NextFunction) => {
    try {
        const answer = await action(res.locals.admin, req, res);
        if (!res.headersSent) res.json(answer ?? { ok: true });
    } catch (error) {
        if (error instanceof PlatformError || error instanceof AccountingError) return res.status(error.status).json({ error: error.message });
        if (error instanceof TooManyCodes) return res.status(429).json({ error: error.message });
        next(error);
    }
};
/** Money, access and anything that cannot be undone. Support admins can look, open a cafe and help people sign in. */
const owner = (action: Action) =>
    handle((admin, req, res) => {
        if (admin.role !== 'OWNER') throw new PlatformError(403, 'You have support access. Ask an admin with full access to do this.');
        return action(admin, req, res);
    });
const id = (req: AuthRequest) => String(req.params.id);
const userId = (req: AuthRequest) => String(req.params.userId);
const body = (req: AuthRequest): Record<string, unknown> => (req.body && typeof req.body === 'object' ? req.body : {});
/** Answers a change with the cafe as it is now. */
const thenCafe = (action: Action): Action => async (admin, req, res) => {
    await action(admin, req, res);
    return getCafe(id(req));
};

router.get('/insights', handle(() => getInsights()));
router.get('/activity', handle((_admin, req) => listPlatformActivity(req.query)));

router.get('/cafes', handle((_admin, req) => listCafes(req.query)));
router.post('/cafes', owner((admin, req) => createCafe(admin, body(req))));
router.get('/cafes/:id', handle((_admin, req) => getCafe(id(req))));
router.post('/cafes/:id/suspend', owner(thenCafe((admin, req) => suspendCafe(admin, id(req), body(req).reason, body(req).unpaid === true))));
router.post('/cafes/:id/reactivate', owner(thenCafe((admin, req) => reactivateCafe(admin, id(req)))));
router.put('/cafes/:id/plan', owner(thenCafe((admin, req) => changePlan(admin, id(req), body(req).planId))));
router.delete('/cafes/:id/plan-request', owner(thenCafe((admin, req) => dismissPlanRequest(admin, id(req)))));
router.put('/cafes/:id/due-date', owner(thenCafe((admin, req) => setDueDate(admin, id(req), body(req).dueDate))));
router.post('/cafes/:id/payments', owner(thenCafe((admin, req) => recordPayment(admin, id(req), body(req)))));
router.post('/cafes/:id/payments/:paymentId/void', owner(thenCafe((admin, req) => voidPayment(admin, id(req), String(req.params.paymentId), body(req).reason))));
router.get('/cafes/:id/export', owner((admin, req, res) => exportCafe(admin, id(req), res)));
router.post('/cafes/:id/delete', owner((admin, req) => deleteCafe(admin, id(req), body(req))));

router.post('/cafes/:id/people/:userId/reset', handle((admin, req) => sendReset(admin, id(req), userId(req))));
router.post('/cafes/:id/people/:userId/sign-out', handle((admin, req) => signOutEverywhere(admin, id(req), userId(req))));
router.put('/cafes/:id/people/:userId/email', owner(thenCafe((admin, req) => changeEmail(admin, id(req), userId(req), body(req).email))));
router.post('/cafes/:id/view', handle((admin, req) => startView(admin, id(req))));
router.post('/views/:id/end', handle((admin, req) => endView(admin, id(req))));

router.get('/plans', handle(() => listPlans()));
router.post('/plans', owner((admin, req) => createPlan(admin, body(req))));
router.put('/plans/:id', owner((admin, req) => updatePlan(admin, id(req), body(req))));

router.get('/announcements', handle(() => listAnnouncements()));
router.post('/announcements', owner((admin, req) => createAnnouncement(admin, body(req))));
router.post('/announcements/:id/end', owner((admin, req) => endAnnouncement(admin, id(req))));

router.get('/settings', handle(() => getSettings()));
router.put('/settings', owner((admin, req) => saveSettings(admin, body(req))));
router.get('/admins', handle(() => listAdmins()));
router.put('/admins/:id/role', owner((admin, req) => setAdminRole(admin, id(req), body(req).role)));
router.delete('/admins/:id', owner((admin, req) => removeAdmin(admin, id(req))));

router.get('/security', handle((admin) => twoFactorStatus(admin.id)));
router.post('/security/setup', handle((admin, req) => setupTwoFactor(admin, body(req).password)));
router.post('/security/enable', handle((admin, req) => enableTwoFactor(admin, body(req).code)));
router.post('/security/disable', handle((admin, req) => disableTwoFactor(admin, body(req).password, body(req).code)));
router.post('/security/recovery-codes', handle((admin, req) => renewRecoveryCodes(admin, body(req).code)));

export default router;
