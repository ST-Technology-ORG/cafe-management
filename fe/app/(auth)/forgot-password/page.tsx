'use client';

import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import AuthCard from '@/components/AuthCard';
import Button from '@/components/ui/Button';
import Input from '@/components/ui/Input';
import { authService } from '@/lib/api/auth-service';
import { forgotPasswordSchema } from '@/lib/utils/validation';

export default function ForgotPasswordPage() {
    const [error, setError] = useState('');
    const [sentTo, setSentTo] = useState('');
    const {
        register,
        handleSubmit,
        formState: { errors, isSubmitting },
    } = useForm<z.infer<typeof forgotPasswordSchema>>({ resolver: zodResolver(forgotPasswordSchema) });

    const onSubmit = async ({ email }: z.infer<typeof forgotPasswordSchema>) => {
        try {
            setError('');
            await authService.forgotPassword(email);
            setSentTo(email);
        } catch (err: unknown) {
            setError(err instanceof Error ? err.message : 'Could not send the email. Please try again.');
        }
    };

    if (sentTo) {
        return (
            <AuthCard
                title="Check your email"
                intro={`If ${sentTo} has an account, a link to choose a new password is on its way. It works for 30 minutes. Check your spam folder too.`}
            />
        );
    }

    return (
        <AuthCard title="Forgot password?" intro="Enter your email and we will send you a link to choose a new one." error={error}>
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
                <Button type="submit" fullWidth isLoading={isSubmitting}>
                    Send link
                </Button>
            </form>
        </AuthCard>
    );
}
