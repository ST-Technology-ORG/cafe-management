import { Request, Response, NextFunction } from 'express';
import prisma from '../config/database';

export const SUSPENDED = 'This cafe is suspended. Please contact support.';

// Checked on every signed-in request, so the answer is kept for a moment. Suspending clears it.
const KEEP_MS = 15_000;
const cache = new Map<string, { until: number; suspended: boolean }>();
export const forgetSuspension = (tenantId: string) => cache.delete(tenantId);

export const isSuspended = async (tenantId: string) => {
    const known = cache.get(tenantId);
    if (known && known.until > Date.now()) return known.suspended;
    const tenant = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { suspendedAt: true } });
    const suspended = Boolean(tenant?.suspendedAt);
    if (cache.size > 1000) cache.clear();
    cache.set(tenantId, { until: Date.now() + KEEP_MS, suspended });
    return suspended;
};

/** For the pages customers open without signing in. An unknown branch is left to the route itself. */
export const requireOpenCafe = (branchIdOf: (req: Request) => unknown) => async (req: Request, res: Response, next: NextFunction) => {
    try {
        const id = branchIdOf(req);
        const branch = typeof id === 'string' ? await prisma.branch.findUnique({ where: { id }, select: { tenantId: true } }) : null;
        if (branch && (await isSuspended(branch.tenantId))) return res.status(403).json({ error: 'This cafe is not taking orders right now.' });
        next();
    } catch (error) {
        next(error);
    }
};
