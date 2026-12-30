import prisma from '../../config/database';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { permissionChanges, permissionsOf } from '../../utils/permissions';
import { SUSPENDED } from '../../utils/suspension';
import { makeChallenge, readChallenge, TwoFactorNeeded, useCode } from '../../utils/two-factor';
import { featuresOf } from '../../utils/features';
import { getSettings, readPermissions } from '../platform/platform.common';
import { provisionCafe } from '../platform/provision';

// JWT secrets must be configured explicitly. A hard-coded fallback would mean
// every deployment signs tokens with a publicly known key, allowing forgery.
const requireSecret = (name: 'JWT_SECRET' | 'JWT_REFRESH_SECRET'): string => {
    const value = process.env[name];
    if (!value || value.trim().length < 16) {
        throw new Error(
            `${name} is not set (or is too short). Set a strong, random ${name} in the environment.`
        );
    }
    return value;
};

export class AuthService {
    static async login(email: string, password: string) {
        const normalizedEmail = email.trim().toLowerCase();
        const user = await prisma.user.findUnique({
            where: { email: normalizedEmail },
            select: {
                id: true,
                email: true,
                password: true,
                name: true,
                imageUrl: true,
                role: true,
                createdAt: true,
                updatedAt: true,
                refreshToken: true,
                isActive: true,
                tenantId: true,
                branches: true,
                tenant: true,
                twoFactorAt: true,
            },
        });

        if (!user || !user.isActive) {
            throw new Error('Invalid credentials');
        }

        const isPasswordValid = await bcrypt.compare(password, user.password);

        if (!isPasswordValid) {
            throw new Error('Invalid credentials');
        }

        // Only said to someone who knows the password.
        if (user.tenant.suspendedAt) {
            throw new Error(SUSPENDED);
        }

        if (user.twoFactorAt) {
            throw new TwoFactorNeeded(makeChallenge(user.id));
        }

        return this.startSession(user.id);
    }

    /** The second step: the code from the app, or a recovery code. */
    static async loginWithCode(challenge: unknown, code: unknown) {
        const userId = readChallenge(challenge);
        if (!userId) throw new Error('Please sign in again');
        if (!(await useCode(userId, code))) throw new Error('That code is not right, or was already used');
        return this.startSession(userId);
    }

    /** Tokens for someone who has already proved who they are. */
    static async startSession(userId: string) {
        const user = await prisma.user.findUniqueOrThrow({
            where: { id: userId },
            select: { id: true, email: true, role: true, tenantId: true, branches: true, isActive: true },
        });
        if (!user.isActive) throw new Error('Invalid credentials');
        const tokens = await this.generateTokens(user);
        await this.updateRefreshToken(user.id, tokens.refreshToken);

        // The email decides the cafe and its branches, so nobody picks them when signing in.
        return { ...tokens, user: await this.getMe(user.id) };
    }

    /**
     * Public self-service sign-up.
     *
     * Security: this endpoint is unauthenticated, so it NEVER accepts a role,
     * tenant or branch from the caller. It always provisions a brand-new tenant
     * and makes the signer the ADMIN (owner) of that new tenant only. Staff
     * accounts inside an existing tenant are created exclusively through the
     * authenticated, role-checked admin "employees" endpoints.
     */
    static async register(data: {
        email: string;
        password: string;
        name: string;
        cafeName?: string;
    }) {
        const normalizedEmail = data.email.trim().toLowerCase();
        const existingUser = await prisma.user.findUnique({
            where: { email: normalizedEmail },
            select: { id: true },
        });

        if (existingUser) {
            throw new Error('User already exists');
        }

        const hashedPassword = await bcrypt.hash(data.password, 10);

        const { user } = await prisma.$transaction(
            (tx) => provisionCafe(tx, { cafeName: data.cafeName?.trim() || `${data.name}'s Cafe`, ownerName: data.name, email: normalizedEmail, password: hashedPassword }),
            { maxWait: 20_000, timeout: 20_000 }
        );
        return this.startSession(user.id);
    }

    static async refreshToken(refreshToken: string) {
        try {
            const secret = requireSecret('JWT_REFRESH_SECRET');
            const decoded = jwt.verify(refreshToken, secret) as { id: string; iat: number };

            const user = await prisma.user.findUnique({
                where: { id: decoded.id },
                select: {
                    id: true,
                    email: true,
                    role: true,
                    refreshToken: true,
                    isActive: true,
                    tenantId: true,
                    branches: true,
                    passwordChangedAt: true,
                    tenant: { select: { suspendedAt: true } },
                }
            });

            // Someone removed from the staff list must not stay signed in.
            if (!user || !user.isActive || !user.refreshToken || user.tenant.suspendedAt) {
                throw new Error('Access Denied');
            }

            // bcrypt only reads the first 72 bytes, which are the same in all of a user's tokens,
            // so the date is what ends the sessions from before a password reset.
            if (user.passwordChangedAt && decoded.iat < Math.floor(user.passwordChangedAt.getTime() / 1000)) {
                throw new Error('Access Denied');
            }

            const isRefreshTokenValid = await bcrypt.compare(refreshToken, user.refreshToken);
            if (!isRefreshTokenValid) {
                throw new Error('Invalid Refresh Token');
            }

            const tokens = await this.generateTokens(user);
            await this.updateRefreshToken(user.id, tokens.refreshToken);

            return tokens;
        } catch (error) {
            throw new Error('Invalid or expired refresh token');
        }
    }

    static async logout(userId: string) {
        await prisma.user.updateMany({
            where: { id: userId },
            data: { refreshToken: null },
        });
    }

    private static async generateTokens(user: any) {
        const secret = requireSecret('JWT_SECRET');
        const refreshSecret = requireSecret('JWT_REFRESH_SECRET');

        const accessToken = jwt.sign(
            {
                id: user.id,
                email: user.email,
                role: user.role,
                tenantId: user.tenantId,
                branchIds: user.branches?.map((b: any) => b.id) || [],
            },
            secret,
            { expiresIn: '15m' }
        );

        const refreshToken = jwt.sign(
            { id: user.id },
            refreshSecret,
            { expiresIn: '7d' }
        );

        return { accessToken, refreshToken };
    }

    /** A platform admin looking at a cafe sees what its owner would see. */
    static async getViewer(userId: string, tenantId: string) {
        const [admin, tenant, branches] = await Promise.all([
            prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { name: true, createdAt: true, updatedAt: true } }),
            prisma.tenant.findUniqueOrThrow({ where: { id: tenantId }, select: { name: true } }),
            prisma.branch.findMany({ where: { tenantId, isActive: true } }),
        ]);
        return {
            ...admin, id: userId, email: '', imageUrl: null, role: 'ADMIN', branchIds: branches.map((branch) => branch.id), branches, tenantId,
            cafeName: tenant.name, platformAdmin: false, viewing: true, permissions: permissionsOf('ADMIN', []), features: await featuresOf(tenantId),
        };
    }

    static async getMe(userId: string) {
        const user = await prisma.user.findUnique({
            where: { id: userId },
            select: {
                id: true,
                email: true,
                name: true,
                imageUrl: true,
                role: true,
                createdAt: true,
                updatedAt: true,
                isActive: true,
                tenantId: true,
                branches: true,
                tenant: true,
                platformRole: true,
                platformPermissions: true,
                twoFactorAt: true,
            },
        });

        if (!user || !user.isActive) {
            throw new Error('User not found or inactive');
        }

        // For ADMIN/SUPER_ADMIN, provide ALL branches of the tenant
        let branches = user.branches;
        if (user.role === 'ADMIN' || user.role === 'SUPER_ADMIN') {
            branches = await prisma.branch.findMany({
                where: { tenantId: user.tenantId, isActive: true }
            });
        }

        return {
            id: user.id,
            email: user.email,
            name: user.name,
            imageUrl: user.imageUrl,
            role: user.role,
            branchIds: branches.map((b: any) => b.id),
            branches: branches,
            tenantId: user.tenantId,
            cafeName: user.tenant.name,
            platformAdmin: user.role === 'SUPER_ADMIN' && user.tenant.isPlatform,
            ...(user.tenant.isPlatform && { platformRole: user.platformRole === 'OWNER' ? 'OWNER' : 'SUPPORT', platformPermissions: readPermissions(user.platformPermissions), twoFactor: Boolean(user.twoFactorAt), mustSetUpTwoFactor: !user.twoFactorAt && (await getSettings()).requireTwoFactor }),
            permissions: permissionsOf(user.role, await permissionChanges(user.tenantId)),
            /** What the cafe's plan includes. */
            features: await featuresOf(user.tenantId),
            createdAt: user.createdAt,
            updatedAt: user.updatedAt,
        };
    }

    private static async updateRefreshToken(userId: string, refreshToken: string) {
        const hash = await bcrypt.hash(refreshToken, 10);
        await prisma.user.updateMany({
            where: { id: userId },
            data: { refreshToken: hash },
        });
    }
}
