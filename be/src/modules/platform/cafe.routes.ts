import { NextFunction, Response, Router } from 'express';
import prisma from '../../config/database';
import { authenticate, AuthRequest } from '../../middleware/auth';
import { requireRole } from '../../middleware/rbac';
import { logged } from '../../utils/activity';
import { listPlans, paymentsOf } from './billing';
import { billingOf, CAFES, getSettings, platformCan, PlatformError } from './platform.common';
import { findPlatformAdmin } from './platform.routes';
import { cafeSelect, showCafe } from './platform.service';

/** What a cafe sees of the platform: announcements, and its own plan. Always for the cafe in the token. */
const router: Router = Router();
router.use(authenticate);
const ownerOnly = requireRole('ADMIN', 'SUPER_ADMIN');

const handle = (action: (tenantId: string, req: AuthRequest) => Promise<unknown>) => async (req: AuthRequest, res: Response, next: NextFunction) => {
    try {
        if (!req.user?.tenantId) return res.status(400).json({ error: 'Tenant context missing' });
        res.json(await action(req.user.tenantId, req));
    } catch (error) {
        if (error instanceof PlatformError) return res.status(error.status).json({ error: error.message });
        next(error);
    }
};

export const noticesFor = async (tenantId: string, isOwner: boolean) => {
    const now = new Date();
    const [announcements, subscription, settings] = await Promise.all([
        prisma.announcement.findMany({
            where: { startsAt: { lte: now }, AND: [{ OR: [{ endsAt: null }, { endsAt: { gt: now } }] }, { OR: [{ tenantIds: { isEmpty: true } }, { tenantIds: { has: tenantId } }] }] },
            select: { id: true, message: true, tone: true },
            orderBy: { createdAt: 'desc' },
            take: 5,
        }),
        isOwner ? prisma.subscription.findFirst({ where: { tenantId, status: 'ACTIVE' }, orderBy: { createdAt: 'desc' }, select: { renewsAt: true, isTrial: true } }) : null,
        getSettings(),
    ]);
    const billing = subscription && billingOf(subscription, settings, now);
    // Staff have no use for this, and an owner only once it is near.
    const show = billing && billing.days !== null && billing.days <= settings.reminderDays;
    return { announcements, billing: show ? { ...billing, supportContact: settings.supportContact } : null };
};

export const billingFor = async (tenantId: string) => {
    const row = await prisma.tenant.findFirst({ where: { ...CAFES, id: tenantId }, select: cafeSelect });
    if (!row) throw new PlatformError(404, 'Cafe not found');
    const [settings, plans, payments] = await Promise.all([getSettings(), listPlans(), paymentsOf(tenantId)]);
    const { plan, billing, usage, requestedPlanId } = showCafe(row, settings);
    return {
        plan, billing, usage, requestedPlanId,
        graceDays: settings.graceDays,
        supportContact: settings.supportContact,
        plans: plans.filter((entry) => entry.isActive).map(({ cafes, ...entry }) => entry),
        payments: payments.filter((payment) => !payment.voidedAt).map(({ note, recordedBy, voidedAt, voidReason, ...payment }) => payment),
    };
};

export const requestPlan = async (tenantId: string, planId: unknown) => {
    const plan = typeof planId === 'string' ? await prisma.plan.findFirst({ where: { id: planId, isActive: true }, select: { id: true } }) : null;
    if (!plan) throw new PlatformError(400, 'Choose a plan');
    const current = await prisma.subscription.findFirst({ where: { tenantId, status: 'ACTIVE' }, orderBy: { createdAt: 'desc' }, select: { planId: true } });
    if (current?.planId === plan.id) throw new PlatformError(409, 'You are already on this plan');
    await prisma.tenant.updateMany({ where: { ...CAFES, id: tenantId }, data: { requestedPlanId: plan.id, requestedPlanAt: new Date() } });
    return billingFor(tenantId);
};

router.get('/notices', handle((tenantId, req) => noticesFor(tenantId, req.user!.role === 'ADMIN' || req.user!.role === 'SUPER_ADMIN')));
router.get(
    '/billing',
    ownerOnly,
    handle(async (tenantId, req) => {
        const billing = await billingFor(tenantId);
        if (!req.user!.viewSession) return billing;
        // Someone from the platform team is looking: what cafes paid is only for those who handle the money.
        const viewer = await findPlatformAdmin(req.user!.id);
        return viewer && platformCan(viewer, 'billing') ? billing : { ...billing, payments: [] };
    })
);
router.post(
    '/billing/plan-request',
    ownerOnly,
    logged('settings', (_req, answer) => `Asked for the plan ${answer.plans.find((plan: { id: string }) => plan.id === answer.requestedPlanId)?.name ?? ''}`.trim()),
    handle((tenantId, req) => requestPlan(tenantId, req.body?.planId))
);

export default router;
