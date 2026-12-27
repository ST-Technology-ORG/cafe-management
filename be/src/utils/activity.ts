import { Response, NextFunction } from 'express';
import prisma from '../config/database';
import { AuthRequest } from '../middleware/auth';

export const ACTIVITY_AREAS = ['orders', 'payments', 'menu', 'stock', 'accounting', 'loyalty', 'staff', 'branches', 'settings', 'signin'] as const;
export type ActivityArea = (typeof ACTIVITY_AREAS)[number];

interface Activity {
    tenantId: string;
    userId: string;
    area: ActivityArea;
    summary: string;
    branchId?: string | null;
}

/** Writes one line to the activity log. A failure here never fails what the person was doing. */
export const recordActivity = async ({ tenantId, userId, area, summary, branchId }: Activity) => {
    try {
        const user = await prisma.user.findFirst({ where: { id: userId, tenantId }, select: { name: true } });
        await prisma.activityLog.create({
            data: { tenantId, userId, userName: user?.name ?? 'Unknown', area, summary: summary.slice(0, 500), branchId: branchId ?? null },
        });
    } catch (error) {
        console.error('Could not write the activity log', error);
    }
};

// Bodies and answers have a different shape on every route.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Json = any;

/**
 * Logs a request once it has succeeded. `describe` gets the answer that was sent, and what `before`
 * loaded ahead of the change; returning null logs nothing.
 */
export const logged =
    (area: ActivityArea, describe: (req: AuthRequest, answer: Json, before: Json) => string | null, before?: (req: AuthRequest) => Promise<Json>) =>
    async (req: AuthRequest, res: Response, next: NextFunction) => {
        let earlier: Json = null;
        try {
            earlier = before && req.user?.tenantId ? await before(req) : null;
        } catch {
            // The route itself reports ids that do not exist.
        }
        const send = res.json.bind(res);
        res.json = (answer: Json) => {
            const { user } = req;
            if (res.statusCode < 400 && user?.tenantId) {
                try {
                    const summary = describe(req, answer, earlier);
                    const branchId = [answer?.branchId, answer?.[0]?.branchId, req.body?.branchId, earlier?.branchId].find((id) => typeof id === 'string' && id);
                    if (summary) void recordActivity({ tenantId: user.tenantId, userId: user.id, area, summary, branchId });
                } catch (error) {
                    console.error('Could not describe an activity', error);
                }
            }
            return send(answer);
        };
        next();
    };

export const rupees = (value: unknown) => `Rs. ${Number(value ?? 0).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

/** "price Rs. 100 to Rs. 120, name Momo to Chicken momo": only what is different. */
export const changesBetween = (before: Json, after: Json, fields: Record<string, string>, show: Record<string, (value: unknown) => string> = {}) =>
    Object.entries(fields)
        .filter(([key]) => String(before?.[key] ?? '') !== String(after?.[key] ?? ''))
        .map(([key, label]) => {
            const text = (value: unknown) => (show[key] ? show[key](value) : value === true ? 'on' : value === false ? 'off' : String(value ?? '') || 'nothing');
            return `${label} ${text(before?.[key])} to ${text(after?.[key])}`;
        })
        .join(', ');
