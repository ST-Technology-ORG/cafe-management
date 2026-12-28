'use client';

import { useState, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import AuthCard from '@/components/AuthCard';
import Button from '@/components/ui/Button';
import Input from '@/components/ui/Input';
import { authService } from '@/lib/api/auth-service';
import { resetPasswordSchema } from '@/lib/utils/validation';

const onHashChange = (changed: () => void) => {
    window.addEventListener('hashchange', changed);
    return () => window.removeEventListener('hashchange', changed);
};
const tokenFromLink = () => new URLSearchParams(window.location.hash.slice(1)).get('token') ?? '';

export default function ResetPasswordPage() {
    // null while the server renders, which never sees what is after the #.
    const token = useSyncExternalStore<string | null>(onHashChange, tokenFromLink, () => null);
    const [error, setError] = useState('');
    const [done, setDone] = useState(false);
    const {
        register,
        handleSubmit,
        formState: { errors, isSubmitting },
    } = useForm<z.infer<typeof resetPasswordSchema>>({ resolver: zodResolver(resetPasswordSchema) });

    const onSubmit = async ({ password }: z.infer<typeof resetPasswordSchema>) => {
        try {
            setError('');
            await authService.resetPassword(token ?? '', password);
            setDone(true);
        } catch (err: unknown) {
            setError(err instanceof Error ? err.message : 'Could not change the password. Please try again.');
        }
    };

    if (done) return <AuthCard title="Password changed" intro="Every device was signed out. Sign in with your new password." />;

    const askAgain = (
        <p className="mt-5 text-center text-sm">
            <Link href="/forgot-password" className="font-semibold text-brand-600">Send me a new link</Link>
        </p>
    );
    if (token === '') {
        return (
            <AuthCard title="This link is not complete" intro="Open it again from the email, or ask for a new one.">
                {askAgain}
            </AuthCard>
        );
    }

    return (
        <AuthCard title="Choose a new password" intro="Use at least 6 characters." error={error}>
            <form onSubmit={handleSubmit(onSubmit)} className="space-y-5">
                <Input
                    label="New password"
                    type="password"
                    autoComplete="new-password"
                    floatingLabel={false}
                    {...register('password')}
                    error={errors.password?.message}
                />
                <Input
                    label="New password again"
                    type="password"
                    autoComplete="new-password"
                    floatingLabel={false}
                    {...register('confirm')}
                    error={errors.confirm?.message}
                />
                <Button type="submit" fullWidth isLoading={isSubmitting} disabled={token === null}>
                    Change password
                </Button>
            </form>
            {error && askAgain}
        </AuthCard>
    );
}
