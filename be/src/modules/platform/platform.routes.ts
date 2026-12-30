import { NextFunction, Response, Router } from 'express';
import { authenticate, AuthRequest } from '../../middleware/auth';
import prisma from '../../config/database';
import { TooManyCodes } from '../../utils/two-factor';
import { AccountingError } from '../accounting/accounting.common';
import { changePlan, createPlan, dismissPlanRequest, listPlans, recordPayment, setDueDate, updatePlan, voidPayment } from './billing';
import { getInsights } from './insights';
import { getSettings, PlatformAdmin, platformCan, PlatformError, PlatformPermission, readPermissions } from './platform.common';
import { getCafe, listCafes, listPlatformActivity, reactivateCafe, suspendCafe } from './platform.service';
import { deleteCafe, exportCafe } from './removal';
import { changeEmail, createAnnouncement, createCafe, endAnnouncement, endView, listAnnouncements, sendReset, signOutEverywhere, startView } from './support';
import { disableTwoFactor, enableTwoFactor, inviteAdmin, listAdmins, removeAdmin, renewRecoveryCodes, saveSettings, setAdminAccess, setupTwoFactor, twoFactorStatus } from './team';

/**
 * These routes reach every cafe, so the role in the token is not enough: the account is read again on
 * each request, and must belong to the platform tenant. Only the create-super-admin script makes that tenant,
 * and only its super admins can add people to it.
 */
export const findPlatformAdmin = async (userId: string): Promise<(PlatformAdmin & { twoFactor: boolean }) | null> => {
    const user = await prisma.user.findFirst({
        where: { id: userId, role: 'SUPER_ADMIN', isActive: true, tenant: { isPlatform: true } },
        select: { id: true, name: true, platformRole: true, platformPermissions: true, twoFactorAt: true },
    });
    return user && { id: user.id, name: user.name, role: user.platformRole === 'OWNER' ? 'OWNER' : 'SUPPORT', permissions: readPermissions(user.platformPermissions), twoFactor: Boolean(user.twoFactorAt) };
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
/** For super admins, and staff who were given this permission. Everyone on the team can look without one. */
const allow = (permission: PlatformPermission, action: Action) =>
    handle((admin, req, res) => {
        if (!platformCan(admin, permission)) throw new PlatformError(403, 'You are not allowed to do this. A super admin can change it in Team.');
        return action(admin, req, res);
    });
/** Access, settings, and anything that takes a cafe's data out or away: super admins only. */
const owner = (action: Action) =>
    handle((admin, req, res) => {
        if (admin.role !== 'OWNER') throw new PlatformError(403, 'Only a super admin can do this');
        return action(admin, req, res);
    });
const id = (req: AuthRequest) => String(req.params.id);
const userId = (req: AuthRequest) => String(req.params.userId);
const body = (req: AuthRequest): Record<string, unknown> => (req.body && typeof req.body === 'object' ? req.body : {});
/** What cafes paid is only for those who handle the money. */
const cafeFor = async (admin: PlatformAdmin, cafeId: string) => {
    const cafe = await getCafe(cafeId);
    return platformCan(admin, 'billing') ? cafe : { ...cafe, payments: null };
};
const insightsFor = async (admin: PlatformAdmin) => {
    const insights = await getInsights();
    return platformCan(admin, 'billing') ? insights : { ...insights, monthlyValue: null, months: insights.months.map((month) => ({ ...month, income: null })) };
};
/** Answers a change with the cafe as it is now. */
const thenCafe = (action: Action): Action => async (admin, req, res) => {
    await action(admin, req, res);
    return cafeFor(admin, id(req));
};

router.get('/insights', handle((admin) => insightsFor(admin)));
router.get('/activity', handle((admin, req) => listPlatformActivity(req.query, platformCan(admin, 'billing'))));

router.get('/cafes', handle((_admin, req) => listCafes(req.query)));
router.post('/cafes', allow('cafes', (admin, req) => createCafe(admin, body(req))));
router.get('/cafes/:id', handle((admin, req) => cafeFor(admin, id(req))));
router.post('/cafes/:id/suspend', allow('cafes', thenCafe((admin, req) => suspendCafe(admin, id(req), body(req).reason, body(req).unpaid === true))));
router.post('/cafes/:id/reactivate', allow('cafes', thenCafe((admin, req) => reactivateCafe(admin, id(req)))));
router.put('/cafes/:id/plan', allow('plans', thenCafe((admin, req) => changePlan(admin, id(req), body(req).planId))));
router.delete('/cafes/:id/plan-request', allow('plans', thenCafe((admin, req) => dismissPlanRequest(admin, id(req)))));
router.put('/cafes/:id/due-date', allow('billing', thenCafe((admin, req) => setDueDate(admin, id(req), body(req).dueDate))));
router.post('/cafes/:id/payments', allow('billing', thenCafe((admin, req) => recordPayment(admin, id(req), body(req)))));
router.post('/cafes/:id/payments/:paymentId/void', allow('billing', thenCafe((admin, req) => voidPayment(admin, id(req), String(req.params.paymentId), body(req).reason))));
router.get('/cafes/:id/export', owner((admin, req, res) => exportCafe(admin, id(req), res)));
router.post('/cafes/:id/delete', owner((admin, req) => deleteCafe(admin, id(req), body(req))));

router.post('/cafes/:id/people/:userId/reset', allow('support', (admin, req) => sendReset(admin, id(req), userId(req))));
router.post('/cafes/:id/people/:userId/sign-out', allow('support', (admin, req) => signOutEverywhere(admin, id(req), userId(req))));
router.put('/cafes/:id/people/:userId/email', owner(thenCafe((admin, req) => changeEmail(admin, id(req), userId(req), body(req).email))));
router.post('/cafes/:id/view', allow('support', (admin, req) => startView(admin, id(req))));
router.post('/views/:id/end', handle((admin, req) => endView(admin, id(req))));

router.get('/plans', handle(() => listPlans()));
router.post('/plans', allow('plans', (admin, req) => createPlan(admin, body(req))));
router.put('/plans/:id', allow('plans', (admin, req) => updatePlan(admin, id(req), body(req))));

router.get('/announcements', handle(() => listAnnouncements()));
router.post('/announcements', allow('announcements', (admin, req) => createAnnouncement(admin, body(req))));
router.post('/announcements/:id/end', allow('announcements', (admin, req) => endAnnouncement(admin, id(req))));

router.get('/settings', handle(() => getSettings()));
router.put('/settings', owner((admin, req) => saveSettings(admin, body(req))));
router.get('/admins', handle(() => listAdmins()));
router.post('/admins', owner((admin, req) => inviteAdmin(admin, body(req))));
router.put('/admins/:id/access', owner((admin, req) => setAdminAccess(admin, id(req), body(req))));
router.delete('/admins/:id', owner((admin, req) => removeAdmin(admin, id(req))));

router.get('/security', handle((admin) => twoFactorStatus(admin.id)));
router.post('/security/setup', handle((admin, req) => setupTwoFactor(admin, body(req).password)));
router.post('/security/enable', handle((admin, req) => enableTwoFactor(admin, body(req).code)));
router.post('/security/disable', handle((admin, req) => disableTwoFactor(admin, body(req).password, body(req).code)));
router.post('/security/recovery-codes', handle((admin, req) => renewRecoveryCodes(admin, body(req).code)));

export default router;
