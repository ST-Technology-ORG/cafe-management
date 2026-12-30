import { Prisma } from '@prisma/client';
import { addDays, dayStart, today } from '../accounting/accounting.common';
import { getSettings } from './platform.common';

/** Makes a cafe with its owner and plan. Used by public sign-up and by platform admins, so both start the same way. */
export const provisionCafe = async (
    tx: Prisma.TransactionClient,
    { cafeName, ownerName, email, password, planId, dueDay }: { cafeName: string; ownerName: string; email: string; password: string; planId?: string; /** undefined = the usual trial, null = never due. */ dueDay?: string | null }
) => {
    const starter = { slug: 'starter', name: 'Starter', branchesLimit: 1, seatsLimit: 5, menuItemsLimit: 50 };
    const plan = planId ? { id: planId } : await tx.plan.upsert({ where: { slug: 'starter' }, update: {}, create: starter });
    const { trialDays } = await getSettings(tx);
    const due = dueDay === undefined ? (trialDays > 0 ? addDays(today(), trialDays) : null) : dueDay;
    const slugBase = email.split('@')[0]?.replace(/[^a-z0-9]+/gi, '-').toLowerCase() || 'tenant';
    const tenant = await tx.tenant.create({
        data: {
            name: cafeName,
            slug: `${slugBase}-${Math.random().toString(36).slice(2, 8)}`,
            planId: plan.id,
            subscriptions: { create: { planId: plan.id, status: 'ACTIVE', renewsAt: due ? dayStart(due) : null, isTrial: Boolean(due) } },
        },
        select: { id: true, name: true },
    });
    const user = await tx.user.create({
        // The owner of their own new cafe, and nothing else.
        data: { name: ownerName, email, password, role: 'ADMIN', tenantId: tenant.id },
        select: { id: true, email: true, role: true, tenantId: true, branches: true },
    });
    return { tenant, user };
};
