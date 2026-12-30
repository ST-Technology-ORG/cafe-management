'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import Icon, { IconName } from '@/components/shell/Icon';
import BrandMark from '@/components/ui/BrandMark';
import { useAuthStore } from '@/lib/store/auth-store';
import { cn } from '@/lib/utils/cn';
import TwoFactor from './TwoFactor';

const LINKS: { href: string; name: string; icon: IconName }[] = [
    { href: '/platform', name: 'Overview', icon: 'chart' },
    { href: '/platform/cafes', name: 'Cafes', icon: 'shop' },
    { href: '/platform/plans', name: 'Plans', icon: 'card' },
    { href: '/platform/announcements', name: 'Announcements', icon: 'bell' },
    { href: '/platform/activity', name: 'Activity', icon: 'clock' },
    { href: '/platform/team', name: 'Team', icon: 'users' },
    { href: '/platform/settings', name: 'Settings', icon: 'gear' },
];

/** The frame of the pages that manage every cafe. It has no branch or cafe menu on purpose. */
export default function PlatformShell({ children }: { children: React.ReactNode }) {
    const pathname = usePathname();
    const router = useRouter();
    const { user, logout, refreshUser, hasHydrated } = useAuthStore();
    const isOpen = (href: string) => (href === '/platform' ? pathname === href : pathname.startsWith(href));

    useEffect(() => {
        if (hasHydrated) void refreshUser();
    }, [hasHydrated, refreshUser]);

    return (
        <div className="app-shell min-h-screen">
            <header className="sticky top-0 z-40 border-b border-[#e5e8ec] bg-white">
                <div className="mx-auto flex h-14 max-w-6xl items-center gap-3 px-4">
                    <span className="flex flex-1 items-center gap-2 text-brand-600">
                        <BrandMark />
                        <span className="text-sm font-bold text-[#111727]">Platform</span>
                    </span>
                    <Link href="/platform/security" className="max-w-48 truncate text-sm text-[#5b6472] hover:underline">{user?.name}</Link>
                    <button
                        type="button"
                        onClick={() => {
                            logout();
                            router.push('/login');
                        }}
                        aria-label="Sign out"
                        title="Sign out"
                        className="grid h-11 w-11 flex-none place-items-center rounded-lg text-[#5b6472] hover:bg-[#f5f7f9]"
                    >
                        <Icon name="logout" />
                    </button>
                </div>
                <nav aria-label="Platform" className="mx-auto flex max-w-6xl overflow-x-auto px-2">
                    {LINKS.map((link) => (
                        <Link
                            key={link.href}
                            href={link.href}
                            aria-current={isOpen(link.href) ? 'page' : undefined}
                            className={cn(
                                'flex h-11 flex-none items-center gap-2 border-b-2 px-3 text-sm font-semibold',
                                isOpen(link.href) ? 'border-brand-600 text-brand-700' : 'border-transparent text-[#5b6472] hover:text-[#111727]'
                            )}
                        >
                            <Icon name={link.icon} />
                            {link.name}
                        </Link>
                    ))}
                </nav>
            </header>
            <main className="mx-auto max-w-6xl p-4 lg:py-6">
                {user?.mustSetUpTwoFactor ? <TwoFactor /> : (
                    <>
                        {user?.twoFactor === false && pathname !== '/platform/security' && (
                            <p role="status" className="mb-4 rounded-lg bg-[#fff0c2] p-3 text-sm text-[#6e4a00]">
                                This account can manage every cafe, but only a password protects it. <Link href="/platform/security" className="font-semibold underline">Turn on two-step sign-in</Link>
                            </p>
                        )}
                        {children}
                    </>
                )}
            </main>
        </div>
    );
}
