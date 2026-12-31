import { NextFunction, Response, Router } from 'express';
import multer from 'multer';
import prisma from '../../config/database';
import { authenticate, AuthRequest } from '../../middleware/auth';
import { requireRole } from '../../middleware/rbac';
import { logged } from '../../utils/activity';
import { hasFeature, requireFeature } from '../../utils/features';
import { requirePermission } from '../../utils/permissions';
import { today } from '../accounting/accounting.common';
import { ai, aiUsage, askManager, getAiSettings, InsightError, morningSummary, saveAiSettings } from './ai';
import { findAlerts } from './alerts';
import { buyingList } from './buying';
import { readMenuPhotos, saveMenuDishes } from './menu-photo';
import { BranchScope, dishProfit } from './profit';

const router: Router = Router();
router.use(authenticate);
router.use(requireRole('ADMIN', 'MANAGER', 'SUPER_ADMIN'));
/** The whole business in one place, and what staff did, is for the owner. */
const ownerOnly = requireRole('ADMIN', 'SUPER_ADMIN');

const handle = (action: (tenantId: string, req: AuthRequest) => Promise<unknown>) => async (req: AuthRequest, res: Response, next: NextFunction) => {
    try {
        if (!req.user?.tenantId) return res.status(400).json({ error: 'Tenant context missing' });
        res.json(await action(req.user.tenantId, req));
    } catch (error) {
        if (error instanceof InsightError) return res.status(error.status).json({ error: error.message });
        next(error);
    }
};
/** Everything here is about one branch, which has to be of this cafe, and for managers one of theirs. */
const inBranch = (action: (scope: BranchScope, req: AuthRequest) => Promise<unknown>, from: 'query' | 'body' = 'query') =>
    handle(async (tenantId, req) => {
        const branchId = req[from]?.branchId;
        if (typeof branchId !== 'string' || !branchId) throw new InsightError(400, 'Select a branch first');
        const mine = req.user!.role !== 'MANAGER' || req.user!.branchIds?.includes(branchId);
        if (!mine || !(await prisma.branch.findFirst({ where: { id: branchId, tenantId, isActive: true }, select: { id: true } }))) throw new InsightError(404, 'Branch not found');
        return action({ tenantId, branchId }, req);
    });
const between = (value: unknown, min: number, max: number, usual: number) => {
    const number = value === undefined ? usual : Number(value);
    if (!Number.isInteger(number) || number < min || number > max) throw new InsightError(400, `Choose a whole number from ${min} to ${max}`);
    return number;
};

router.get('/profit', requireFeature('profit.dishes'), requirePermission('reports'), inBranch((scope, req) => dishProfit(scope, between(req.query.target, 10, 90, 65))));
router.get('/buying', requireFeature('profit.buying'), requirePermission('stock'), inBranch((scope, req) => buyingList(scope, between(req.query.days, 1, 7, 1))));
router.get('/alerts', requireFeature('alerts'), ownerOnly, inBranch((scope, req) => findAlerts(scope, between(req.query.days, 1, 30, 7))));

router.get(
    '/assistant',
    requireFeature('ai.ask', 'ai.summary'),
    ownerOnly,
    handle(async (tenantId) => {
        const hasSummary = await hasFeature(tenantId, 'ai.summary');
        const [usage, settings, summary] = await Promise.all([aiUsage(tenantId), getAiSettings(tenantId), prisma.aiSummary.findUnique({ where: { tenantId_day: { tenantId, day: today() } } })]);
        return { isOn: ai.isOn(), usage, settings, summary: (hasSummary && summary?.text) || null };
    })
);
router.post('/ask', requireFeature('ai.ask'), ownerOnly, inBranch(({ tenantId, branchId }, req) => askManager(tenantId, branchId, req.body), 'body'));
router.post('/summary', requireFeature('ai.summary'), ownerOnly, handle(async (tenantId) => ({ summary: (await morningSummary(tenantId)).text })));
router.put('/settings', requireFeature('ai.summary'), ownerOnly, logged('settings', ({ body }) => `Turned the morning summary ${body.morningSummary ? 'on' : 'off'}`), handle((tenantId, req) => saveAiSettings(tenantId, req.body || {})));

const photos = multer({ storage: multer.memoryStorage(), limits: { fileSize: 6 * 1024 * 1024, files: 4 } }).array('photos', 4);
const takePhotos = (req: AuthRequest, res: Response, next: NextFunction) =>
    photos(req, res, (error: unknown) => (error ? res.status(400).json({ error: 'Choose up to 4 photos of at most 6 MB each' }) : next()));
router.post('/menu-photo', requireFeature('ai.menuPhoto'), requirePermission('menu'), takePhotos, inBranch((scope, req) => readMenuPhotos(scope, ((req as AuthRequest & { files?: Express.Multer.File[] }).files ?? []).map((file) => file.buffer)), 'body'));
router.post('/menu-photo/save', requireFeature('ai.menuPhoto'), requirePermission('menu'), logged('menu', (_req, answer) => `Added ${answer.added} dishes from a menu photo`), inBranch((scope, req) => saveMenuDishes(scope, req.body.dishes), 'body'));

export default router;
