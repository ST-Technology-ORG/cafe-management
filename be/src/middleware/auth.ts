import { Request, Response, NextFunction } from 'express';
import jwt from 'jsonwebtoken';
import prisma from '../config/database';
import { isSuspended, SUSPENDED } from '../utils/suspension';

export interface AuthRequest extends Request {
    user?: {
        id: string;
        email: string;
        role: string;
        tenantId?: string;
        branchIds?: string[];
        branchId?: string; // Keep for legacy compatibility during transition
        /** Set when a platform admin is only looking at this cafe. */
        viewSession?: string;
    };
}

export const authenticate = async (
    req: Request,
    res: Response,
    next: NextFunction
) => {
    try {
        const authHeader = req.headers.authorization;

        if (!authHeader || !authHeader.startsWith('Bearer ')) {
            return res.status(401).json({ error: 'No token provided' });
        }

        const token = authHeader.substring(7);
        const secret = process.env.JWT_SECRET;
        if (!secret || secret.trim().length < 16) {
            // Misconfiguration: refuse rather than fall back to a known default key.
            return res.status(500).json({ error: 'Server auth is misconfigured' });
        }

        const decoded = jwt.verify(token, secret) as {
            id: string;
            email: string;
            role: string;
            tenantId?: string;
            branchIds?: string[];
            branchId?: string;
            viewSession?: string;
        };

        // For backward compatibility, set branchId to the first branch if available
        if (!decoded.branchId && decoded.branchIds && decoded.branchIds.length > 0) {
            decoded.branchId = decoded.branchIds[0];
        }

        (req as AuthRequest).user = decoded;
    } catch (error) {
        return res.status(401).json({ error: 'Invalid or expired token' });
    }

    try {
        // An access token outlives a suspension by up to 15 minutes, so the cafe is checked as well.
        const { id, tenantId, viewSession } = (req as AuthRequest).user!;
        if (viewSession) {
            if (req.method !== 'GET' && req.method !== 'HEAD') return res.status(403).json({ error: 'You are only looking at this cafe, so nothing can be changed.' });
            // Read each time, so ending it or removing the admin counts at once. A suspended cafe can still be looked at.
            const [session, admin] = await Promise.all([
                prisma.viewSession.findFirst({ where: { id: viewSession, userId: id, tenantId, endedAt: null, expiresAt: { gt: new Date() } }, select: { id: true } }),
                prisma.user.findFirst({ where: { id, role: 'SUPER_ADMIN', isActive: true, tenant: { isPlatform: true } }, select: { id: true } }),
            ]);
            return session && admin ? next() : res.status(401).json({ error: 'This view has ended' });
        }
        if (tenantId && (await isSuspended(tenantId))) return res.status(403).json({ error: SUSPENDED });
    } catch (error) {
        return next(error);
    }
    next();
};
