import { Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import { AuthService } from './auth.service';
import { requestPasswordReset, resetPassword, WeakPassword } from './password-reset';
import { mailer } from '../../utils/mailer';
import { body, validationResult } from 'express-validator';
import { recordActivity } from '../../utils/activity';
import { safeErrorMessage } from '../../utils/errors';
import { SUSPENDED } from '../../utils/suspension';
import { TooManyCodes, TwoFactorNeeded } from '../../utils/two-factor';

const isDatabaseUnavailableError = (error: unknown) => {
    if (error instanceof Prisma.PrismaClientInitializationError) {
        return true;
    }

    if (!(error instanceof Error)) {
        return false;
    }

    return (
        error.message.includes("Can't reach database server") ||
        error.message.includes('Error querying the database')
    );
};

const getAuthErrorResponse = (error: unknown, fallbackMessage: string) => {
    if (isDatabaseUnavailableError(error)) {
        return {
            status: 503,
            error: 'Database unavailable. Check DATABASE_URL and make sure PostgreSQL is reachable.',
        };
    }

    if (error instanceof Error && error.message === 'Invalid credentials') {
        return { status: 401, error: error.message };
    }

    if (error instanceof Error && error.message === SUSPENDED) {
        return { status: 403, error: error.message };
    }

    return {
        status: 500,
        error: safeErrorMessage(error, fallbackMessage),
    };
};

export class AuthController {
    static loginValidation = [
        body('email').isEmail().withMessage('Invalid email'),
        body('password').notEmpty().withMessage('Password is required'),
    ];

    // Public sign-up: only these fields are accepted. role / tenantId / branchIds
    // are intentionally NOT read here — the new user always becomes the ADMIN of a
    // brand-new tenant (see AuthService.register).
    static registerValidation = [
        body('email').isEmail().withMessage('Invalid email'),
        body('password')
            .isLength({ min: 6 })
            .withMessage('Password must be at least 6 characters'),
        body('name').notEmpty().withMessage('Name is required'),
        body('cafeName')
            .optional()
            .isString()
            .trim()
            .isLength({ min: 2, max: 80 })
            .withMessage('Cafe name must be 2 to 80 characters'),
    ];

    static async login(req: Request, res: Response) {
        try {
            const errors = validationResult(req);
            if (!errors.isEmpty()) {
                return res.status(400).json({ errors: errors.array() });
            }

            const { email, password } = req.body;
            const result = await AuthService.login(email, password);
            void recordActivity({ tenantId: result.user.tenantId, userId: result.user.id, area: 'signin', summary: 'Signed in' });

            res.json(result);
        } catch (error) {
            if (error instanceof TwoFactorNeeded) return res.json({ twoFactorRequired: true, challenge: error.challenge });
            const { status, error: message } = getAuthErrorResponse(error, 'Login failed');
            res.status(status).json({ error: message });
        }
    }

    static async loginWithCode(req: Request, res: Response) {
        try {
            const result = await AuthService.loginWithCode(req.body?.challenge, req.body?.code);
            void recordActivity({ tenantId: result.user.tenantId, userId: result.user.id, area: 'signin', summary: 'Signed in with a code' });
            res.json(result);
        } catch (error) {
            if (error instanceof TooManyCodes) return res.status(429).json({ error: error.message });
            const { status, error: message } = getAuthErrorResponse(error, 'Login failed');
            res.status(status === 500 ? 401 : status).json({ error: message });
        }
    }

    static async register(req: Request, res: Response) {
        try {
            const errors = validationResult(req);
            if (!errors.isEmpty()) {
                return res.status(400).json({ errors: errors.array() });
            }

            const { email, password, name, cafeName } = req.body;
            const result = await AuthService.register({
                email,
                password,
                name,
                cafeName,
            });

            res.status(201).json(result);
        } catch (error) {
            const { status, error: message } = getAuthErrorResponse(error, 'Registration failed');
            res.status(status).json({ error: message });
        }
    }

    static forgotPasswordValidation = [body('email').isEmail().withMessage('Invalid email')];

    static resetPasswordValidation = [
        body('token').isString().notEmpty().withMessage('This link is not complete. Open it again from the email.'),
        body('password')
            .isString()
            .isLength({ min: 6, max: 72 })
            .withMessage('Password must be 6 to 72 characters'),
    ];

    static async forgotPassword(req: Request, res: Response) {
        const errors = validationResult(req);
        if (!errors.isEmpty()) {
            return res.status(400).json({ errors: errors.array() });
        }
        if (!mailer.isConfigured()) {
            console.error('Password reset was requested, but SMTP_HOST, SMTP_USER or SMTP_PASS is not set');
            return res.status(503).json({ error: 'Password reset emails are not set up yet. Please contact support.' });
        }

        // Answered before looking the email up, so neither the answer nor its timing shows who has an account.
        res.json({ message: 'If that email has an account, a reset link is on its way.' });
        requestPasswordReset(req.body.email).catch((error) => console.error('Could not send a password reset email', error));
    }

    static async resetPassword(req: Request, res: Response) {
        try {
            const errors = validationResult(req);
            if (!errors.isEmpty()) {
                return res.status(400).json({ errors: errors.array() });
            }

            const user = await resetPassword(req.body.token, req.body.password);
            if (!user) {
                return res.status(400).json({ error: 'This link has expired or was already used. Ask for a new one.' });
            }
            void recordActivity({ tenantId: user.tenantId, userId: user.id, area: 'signin', summary: 'Reset their password by email' });
            res.json({ message: 'Your password has been changed.' });
        } catch (error) {
            if (error instanceof WeakPassword) return res.status(400).json({ error: error.message });
            const { status, error: message } = getAuthErrorResponse(error, 'Could not change the password');
            res.status(status).json({ error: message });
        }
    }

    static async getMe(req: any, res: Response) {
        try {
            if (!req.user?.id) {
                return res.status(401).json({ error: 'Unauthorized' });
            }

            const result = req.user.viewSession ? await AuthService.getViewer(req.user.id, req.user.tenantId) : await AuthService.getMe(req.user.id);
            res.json(result);
        } catch (error) {
            const { status, error: message } = getAuthErrorResponse(error, 'Failed to fetch profile');
            res.status(status).json({ error: message });
        }
    }

    static async refreshToken(req: Request, res: Response) {
        try {
            const { refreshToken } = req.body;
            if (!refreshToken) {
                return res.status(400).json({ error: 'Refresh token is required' });
            }

            const result = await AuthService.refreshToken(refreshToken);
            res.json(result);
        } catch (error) {
            const { status, error: message } = getAuthErrorResponse(error, 'Refresh token failed');
            res.status(status === 500 ? 401 : status).json({ error: message });
        }
    }

    static async logout(req: Request, res: Response) {
        try {
            // Optional: Invalidate refresh token if user ID is available
            // This requires the route to be authenticated or passing userId
            const { userId } = req.body;
            if (userId) {
                await AuthService.logout(userId);
            }
            res.json({ message: 'Logged out successfully' });
        } catch (error) {
            res.status(500).json({ error: 'Logout failed' });
        }
    }
}
