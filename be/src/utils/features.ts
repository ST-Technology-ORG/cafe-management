import { NextFunction, Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import prisma from '../config/database';
import type { AuthRequest } from '../middleware/auth';

/**
 * What a plan can include or leave out. Taking orders, the menu, tables, payments, staff and printing are in every plan.
 * 'accounting.journal' is a part of 'accounting': it can be left out by itself, and is out whenever accounting is.
 */
export const FEATURES = {
    qrOrdering: 'QR ordering',
    voice: 'The voice assistant',
    reservations: 'Reservations',
    offers: 'Offers and coupons',
    loyalty: 'Stamp cards',
    inventory: 'Stock and recipes',
    'inventory.purchases': 'Purchases',
    'inventory.suppliers': 'Suppliers',
    'inventory.recipes': 'Recipes',
    accounting: 'Accounting',
    'accounting.expenses': 'Expenses',
    'accounting.owed': 'Money owed',
    'accounting.journal': 'The journal',
    'accounting.accounts': 'The accounts list',
    'accounting.reports': 'Financial reports',
    reports: 'Sales reports and customers',
    'reports.sales': 'Sales reports',
    'reports.customers': 'The customer list',
    profit: 'Profit per dish and the buying list',
    'profit.dishes': 'Profit per dish',
    'profit.buying': 'The buying list',
    alerts: 'Theft and mistake alerts',
    ai: 'The AI manager',
    'ai.ask': 'Questions to the AI',
    'ai.summary': 'The morning summary',
    'ai.menuPhoto': 'The menu from a photo',
    roles: 'User roles',
    activityLog: 'The activity log',
} as const;
export type Feature = keyof typeof FEATURES;
export const FEATURE_KEYS = Object.keys(FEATURES) as Feature[];

const moduleOf = (key: Feature) => key.split('.')[0] as Feature;
const partsOf = (key: Feature) => FEATURE_KEYS.filter((part) => part.startsWith(`${key}.`));
/** These are nothing but their parts, so without any part they are out. Stock and accounting have pages of their own. */
const ONLY_PARTS: Feature[] = ['reports', 'profit', 'ai'];

/** Plans store what they leave out, so a feature made later is in every plan until someone unticks it. */
export const includedIn = (withoutFeatures: string[]) => {
    const isIn = (key: Feature) => !withoutFeatures.includes(key) && !withoutFeatures.includes(moduleOf(key));
    return FEATURE_KEYS.filter((key) => isIn(key) && (!ONLY_PARTS.includes(key) || partsOf(key).some(isIn)));
};
/** The other way round: what to store for a plan with these features. A part without its module does not count. */
export const leftOutOf = (features: unknown[]) => {
    const included = includedIn(FEATURE_KEYS.filter((key) => !features.includes(key)));
    return FEATURE_KEYS.filter((key) => !included.includes(key));
};
/** Names some features, with a module standing for its parts. `after` is what the plan has now. */
export const describeFeatures = (keys: Feature[], after: Feature[]) =>
    keys
        .filter((key) => key === moduleOf(key) || !keys.includes(moduleOf(key)))
        .map((key) => {
            const missing = after.includes(key) ? partsOf(key).filter((part) => !after.includes(part)) : [];
            return FEATURES[key] + (missing.length ? ` (without ${missing.map((part) => FEATURES[part]).join(', ')})` : '');
        })
        .join(' and ');

// Checked on many requests, so the answer is kept for a moment. Changing a plan clears it.
const KEEP_MS = 15_000;
const cache = new Map<string, { until: number; features: Feature[] }>();
export const forgetFeatures = (tenantId?: string) => (tenantId ? cache.delete(tenantId) : cache.clear());

/** Without a plan nothing is left out, just as nothing is limited. Inside a transaction, pass it: there is one connection. */
export const featuresOf = async (tenantId: string, tx: Prisma.TransactionClient = prisma): Promise<Feature[]> => {
    const known = cache.get(tenantId);
    if (known && known.until > Date.now()) return known.features;
    const subscription = await tx.subscription.findFirst({ where: { tenantId, status: 'ACTIVE' }, orderBy: { createdAt: 'desc' }, select: { plan: { select: { withoutFeatures: true } } } });
    const features = includedIn(subscription?.plan.withoutFeatures ?? []);
    if (cache.size > 1000) cache.clear();
    cache.set(tenantId, { until: Date.now() + KEEP_MS, features });
    return features;
};
export const hasFeature = async (tenantId: string, feature: Feature, tx?: Prisma.TransactionClient) => (await featuresOf(tenantId, tx)).includes(feature);

const refuse = (res: Response, feature: Feature) =>
    res.status(403).json({ error: `${FEATURES[feature]}: not in your plan. The owner can ask for another plan in Settings, Plan & Billing.`, code: 'NOT_IN_PLAN' });

/** Lets the request through when the cafe's plan has at least one of these. */
export const requireFeature =
    (...anyOf: Feature[]) =>
    async (req: AuthRequest, res: Response, next: NextFunction) => {
        try {
            const features = req.user?.tenantId ? await featuresOf(req.user.tenantId) : [];
            if (anyOf.some((key) => features.includes(key))) return next();
            refuse(res, anyOf[0]!);
        } catch (error) {
            next(error);
        }
    };

/** The same for what customers use without signing in. An unknown branch is left to the route itself. */
export const requireBranchFeature = (feature: Feature, branchIdOf: (req: Request) => unknown) => async (req: Request, res: Response, next: NextFunction) => {
    try {
        const id = branchIdOf(req);
        const branch = typeof id === 'string' ? await prisma.branch.findUnique({ where: { id }, select: { tenantId: true } }) : null;
        if (branch && !(await hasFeature(branch.tenantId, feature))) {
            return res.status(403).json({ error: feature === 'qrOrdering' ? 'Please order with the staff. This cafe does not take orders by phone.' : 'This cafe does not offer this.', code: 'NOT_IN_PLAN' });
        }
        next();
    } catch (error) {
        next(error);
    }
};
