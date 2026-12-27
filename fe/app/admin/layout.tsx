'use client';

import { useEffect } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import ProtectedRoute from '@/components/ProtectedRoute';
import AppShell from '@/components/shell/AppShell';
import { isClosedPage } from '@/components/shell/navigation';
import { useAuthStore } from '@/lib/store/auth-store';
import { UserRole } from '@/lib/types';

const ADMIN_ONLY = ['/admin/branches', '/admin/theme'];

function NotAllowed() {
    return (
        <div className="panel p-10 text-center">
            <h1 className="text-lg font-bold">You cannot open this page</h1>
            <p className="mt-1 text-sm text-[#5b6472]">The owner can allow it for your role in Settings, User Roles.</p>
        </div>
    );
}

export default function AdminLayout({ children }: { children: React.ReactNode }) {
    const pathname = usePathname();
    const router = useRouter();
    const user = useAuthStore((state) => state.user);
    const role = user?.role;
    const closed = isClosedPage(pathname, user);
    const blocked =
        role === UserRole.MANAGER &&
        (pathname === '/admin' || ADMIN_ONLY.some((path) => pathname === path || pathname.startsWith(`${path}/`)));

    useEffect(() => {
        if (blocked) router.replace('/staff');
    }, [blocked, router]);

    return (
        <ProtectedRoute requiredRole={['ADMIN', 'MANAGER', 'SUPER_ADMIN']}>
            <AppShell>{blocked ? null : closed ? <NotAllowed /> : children}</AppShell>
        </ProtectedRoute>
    );
}
