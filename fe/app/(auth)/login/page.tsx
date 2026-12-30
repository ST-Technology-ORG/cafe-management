'use client';
import { logger } from '@/lib/utils/logger';

import { FormEvent, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import Image from 'next/image';
import Link from 'next/link';
import { authService } from '@/lib/api/auth-service';
import { useAuthStore } from '@/lib/store/auth-store';
import { AuthResponse } from '@/lib/types';
import { loginSchema, LoginFormData } from '@/lib/utils/validation';
import Button from '@/components/ui/Button';
import Input from '@/components/ui/Input';

export default function LoginPage() {
    const router = useRouter();
    const setAuth = useAuthStore((state) => state.setAuth);
    const [error, setError] = useState<string>('');
    const [isLoading, setIsLoading] = useState(false);
    // Set once the password was right for someone with two-step sign-in.
    const [challenge, setChallenge] = useState('');
    const [code, setCode] = useState('');

    const {
        register,
        handleSubmit,
        formState: { errors },
    } = useForm<LoginFormData>({
        resolver: zodResolver(loginSchema),
    });

    const onSubmit = async (data: LoginFormData) => {
        try {
            logger.debug('🔑 [Login] Submitting login form:', { email: data.email });
            setIsLoading(true);
            setError('');

            const response = await authService.login(data);
            if ('twoFactorRequired' in response) {
                setChallenge(response.challenge);
                return;
            }
            enter(response);
        } catch (err: unknown) {
            setError(err instanceof Error ? err.message : 'Login failed. Please try again.');
        } finally {
            setIsLoading(false);
        }
    };

    const onCode = async (event: FormEvent) => {
        event.preventDefault();
        try {
            setIsLoading(true);
            setError('');
            enter(await authService.loginWithCode(challenge, code));
        } catch (err: unknown) {
            const message = err instanceof Error ? err.message : 'Login failed. Please try again.';
            setError(message);
            setCode('');
            // The step after the password lasts 5 minutes.
            if (message === 'Please sign in again') setChallenge('');
        } finally {
            setIsLoading(false);
        }
    };

    const enter = (response: AuthResponse) => {
        logger.debug('✅ [Login] Login API response:', {
            userId: response.user.id,
            email: response.user.email,
            role: response.user.role,
            hasAccessToken: !!response.accessToken,
            hasRefreshToken: !!response.refreshToken
        });

        setAuth(response.user, response.accessToken, response.refreshToken);
        logger.debug('💾 [Login] Auth state updated via setAuth');

        // Redirect based on role
        if (response.user.platformAdmin) {
            router.push('/platform');
        } else if (response.user.role === 'ADMIN' || response.user.role === 'SUPER_ADMIN') {
            logger.debug('🔀 [Login] Redirecting to /admin');
            router.push('/admin');
        } else if (response.user.role === 'MANAGER' || response.user.role === 'EMPLOYEE') {
            logger.debug('🔀 [Login] Redirecting to /staff/orders');
            router.push('/staff/orders');
        } else {
            logger.debug('🔀 [Login] Redirecting to /');
            router.push('/');
        }
    };

    return (
        <div className="app-shell flex min-h-screen items-center justify-center p-4">
            <div className="w-full max-w-sm">
                <div className="panel p-7">
                    <div className="mb-6">
                        <Image src="/logo.png" alt="ST Technology, your end-to-end IT partner" width={599} height={339} priority className="mx-auto mb-7 h-auto w-44" />
                        <h1 className="text-2xl font-bold">Welcome back</h1>
                        <p className="mt-1 text-sm text-[#5b6472]">Your email opens your cafe and branch.</p>
                    </div>

                    {/* Error message */}
                    {error && (
                        <div role="alert" className="mb-5 rounded-lg bg-[#fde0e3] p-3 text-sm text-[#9b1c2c]">
                            {error}
                        </div>
                    )}

                    {challenge ? (
                        <form onSubmit={onCode} className="space-y-5">
                            <div>
                                <label htmlFor="code" className="mb-1 block text-sm font-medium">Code from your authenticator app</label>
                                <input id="code" value={code} onChange={(event) => setCode(event.target.value)} autoFocus required autoComplete="one-time-code" maxLength={20} className="w-full rounded-lg border px-4 py-3 text-lg tracking-widest" />
                                <p className="mt-1 text-sm text-[#5b6472]">Lost your phone? Type one of your recovery codes.</p>
                            </div>
                            <Button type="submit" fullWidth isLoading={isLoading}>Continue</Button>
                            <button type="button" onClick={() => { setChallenge(''); setCode(''); setError(''); }} className="w-full text-center text-sm font-semibold text-brand-600">Back</button>
                        </form>
                    ) : (
                    <form onSubmit={handleSubmit(onSubmit)} className="space-y-5">
                        <Input
                            label="Email"
                            type="email"
                            autoComplete="email"
                            floatingLabel={false}
                            placeholder="name@example.com"
                            {...register('email')}
                            error={errors.email?.message}
                        />

                        <Input
                            label="Password"
                            type="password"
                            autoComplete="current-password"
                            floatingLabel={false}
                            placeholder="Your password"
                            {...register('password')}
                            error={errors.password?.message}
                        />
                        <p className="text-right text-sm">
                            <Link href="/forgot-password" className="font-semibold text-brand-600">Forgot password?</Link>
                        </p>

                        <Button
                            type="submit"
                            fullWidth
                            isLoading={isLoading}
                            className="mt-6"
                        >
                            Sign in
                        </Button>
                    </form>
                    )}
                    <p className="mt-6 border-t border-[#e5e8ec] pt-5 text-center text-sm text-[#5b6472]">
                        New cafe? <Link href="/register" className="font-semibold text-brand-600">Create an account</Link>
                    </p>
                </div>

                {/* Footer */}
                <p className="mt-5 text-center text-sm text-[#5b6472]">
                    Cafe Management System © 2026
                </p>
            </div>
        </div>
    );
}
