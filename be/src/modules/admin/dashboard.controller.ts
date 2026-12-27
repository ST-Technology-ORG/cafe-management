import { Response } from 'express';
import { AuthRequest } from '../../middleware/auth';
import { safeErrorMessage } from '../../utils/errors';
import { AccountingError, addDays, DAY_MS, dayToDate, parseDay, today } from '../accounting/accounting.common';
import { DashboardService } from './dashboard.service';

const MAX_DAYS = 92;

/** GET /admin/reports/dashboard?from=YYYY-MM-DD&to=YYYY-MM-DD&branchId= */
export async function getDashboard(req: AuthRequest, res: Response) {
    try {
        if (!req.user?.tenantId) return res.status(400).json({ error: 'Tenant context missing' });
        const to = req.query.to ? parseDay(req.query.to, 'To') : today();
        const from = req.query.from ? parseDay(req.query.from, 'From') : addDays(to, -6);
        const days = (dayToDate(to).getTime() - dayToDate(from).getTime()) / DAY_MS + 1;
        if (days < 1) throw new AccountingError('The first day must be before the last day');
        if (days > MAX_DAYS) throw new AccountingError(`Choose at most ${MAX_DAYS} days`);

        const branchId = typeof req.query.branchId === 'string' && req.query.branchId ? req.query.branchId : undefined;
        const allowed = req.user.role === 'MANAGER' ? req.user.branchIds ?? [] : undefined;
        if (branchId && allowed && !allowed.includes(branchId)) throw new AccountingError('Forbidden: Not your branch', 403);

        res.json(await DashboardService.dashboard({ tenantId: req.user.tenantId, branchIds: branchId ? [branchId] : allowed }, from, to, days));
    } catch (error) {
        res.status(error instanceof AccountingError ? error.status : 500).json({ error: safeErrorMessage(error, 'Failed to load the dashboard') });
    }
}
