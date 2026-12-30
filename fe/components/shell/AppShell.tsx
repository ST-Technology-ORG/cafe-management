'use client';

import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { useAuthStore } from '@/lib/store/auth-store';
import { useSidebarStore } from '@/lib/store/sidebar-store';
import BranchSelector from '@/components/ui/BranchSelector';
import { UserRole } from '@/lib/types';
import { cn } from '@/lib/utils/cn';
import { userCan } from '@/lib/hooks/use-can';
import { inPlan } from '@/lib/utils/features';
import { useLowStock } from '@/lib/hooks/useLowStock';
import Icon from './Icon';
import MenuSearch from './MenuSearch';
import Notices from './Notices';
import { navigationFor, pageTitle } from './navigation';
import Sidebar from './Sidebar';

const isLargeScreen = () => window.matchMedia('(min-width: 1024px)').matches;

/** Sidebar and top bar shared by the admin and staff areas. */
export default function AppShell({ children }: { children: React.ReactNode }) {
    const pathname = usePathname();
    const router = useRouter();
    const { user, logout, selectedBranchId, setSelectedBranchId, refreshUser, hasHydrated, stopView } = useAuthStore();
    // Large screens: the drawer pushes the page, folds to icons and stays as the user left it. Small ones: it slides over the page.
    const { drawerOpen, setDrawerOpen } = useSidebarStore();
    const [menuOpen, setMenuOpen] = useState(false);
    const [searchOpen, setSearchOpen] = useState(false);
    const toggleDrawer = useCallback(() => {
        if (isLargeScreen()) setDrawerOpen(!useSidebarStore.getState().drawerOpen);
        else setMenuOpen((open) => !open);
    }, [setDrawerOpen]);
    const [search, setSearch] = useState('');
    const nav = useMemo(() => navigationFor(user), [user]);
    // The order-taking screen fills the page and brings its own header.
    const isPos = pathname === '/staff/orders';
    const canSearchOrders = user?.role !== UserRole.EMPLOYEE;
    // Stock is managed by admins and managers only.
    const lowStock = useLowStock(selectedBranchId, Boolean(user) && user?.role !== UserRole.EMPLOYEE && userCan(user, 'stock') && inPlan(user, 'inventory'));

    useEffect(() => {
        if (hasHydrated) void refreshUser();
    }, [hasHydrated, refreshUser]);

    useEffect(() => {
        window.addEventListener('staff:toggle-sidebar', toggleDrawer);
        return () => window.removeEventListener('staff:toggle-sidebar', toggleDrawer);
    }, [toggleDrawer]);

    useEffect(() => {
        const onKey = (event: KeyboardEvent) => {
            if (!(event.ctrlKey || event.metaKey) || event.shiftKey || event.altKey || event.key.toLowerCase() !== 'k') return;
            event.preventDefault();
            setSearchOpen(true);
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, []);

    useEffect(() => {
        if (!menuOpen) return;
        const previous = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        const onKey = (event: KeyboardEvent) => event.key === 'Escape' && setMenuOpen(false);
        document.addEventListener('keydown', onKey);
        // Growing past the breakpoint hides this drawer, so it must not keep the page locked.
        const large = window.matchMedia('(min-width: 1024px)');
        const onResize = () => large.matches && setMenuOpen(false);
        large.addEventListener('change', onResize);
        return () => {
            large.removeEventListener('change', onResize);
            document.body.style.overflow = previous;
            document.removeEventListener('keydown', onKey);
        };
    }, [menuOpen]);

    const handleLogout = () => {
        if (user?.viewing) {
            stopView();
            router.push('/platform/cafes');
            return;
        }
        logout();
        router.push('/login');
    };

    const handleSearch = (event: FormEvent) => {
        event.preventDefault();
        router.push(`/admin/orders?search=${encodeURIComponent(search.trim())}`);
        window.dispatchEvent(new CustomEvent('orders:search', { detail: search.trim() }));
    };

    const sidebarProps = {
        nav,
        pathname,
        lowStockCount: lowStock.length,
        onLogout: handleLogout,
        onNavigate: () => setMenuOpen(false),
        onSearch: () => {
            setMenuOpen(false);
            setSearchOpen(true);
        },
    };

    return (
        <div className="app-shell min-h-screen">
            <aside
                id="app-drawer"
                className={cn(
                    'fixed inset-y-0 left-0 z-50 hidden overflow-hidden transition-[width] duration-200 motion-reduce:transition-none lg:block',
                    drawerOpen ? 'w-60' : 'w-16'
                )}
            >
                <Sidebar {...sidebarProps} rail={!drawerOpen} onCollapse={toggleDrawer} />
            </aside>
            {!drawerOpen && !isPos && (
                <button
                    type="button"
                    onClick={toggleDrawer}
                    title="Expand menu"
                    aria-label="Expand menu"
                    className="fixed left-[52px] top-4 z-50 hidden h-6 w-6 place-items-center rounded-full border border-[#d5dae1] bg-white text-[#111727] hover:bg-brand-50 lg:grid"
                >
                    <Icon name="chevron" className="h-3.5 w-3.5" />
                </button>
            )}

            <div
                inert={!menuOpen}
                className={cn('fixed inset-0 z-[70] transition-[visibility] duration-200 motion-reduce:transition-none lg:hidden', !menuOpen && 'invisible')}
            >
                <div
                    className={cn('absolute inset-0 bg-black/60 transition-opacity duration-200 motion-reduce:transition-none', !menuOpen && 'opacity-0')}
                    onClick={() => setMenuOpen(false)}
                />
                <aside
                    className={cn(
                        'absolute inset-y-0 left-0 w-72 max-w-[85vw] transition-[translate] duration-200 motion-reduce:transition-none',
                        !menuOpen && '-translate-x-full'
                    )}
                >
                    <Sidebar {...sidebarProps} overlay onCollapse={() => setMenuOpen(false)} />
                </aside>
            </div>

            <div className={cn('transition-[padding] duration-200 motion-reduce:transition-none', drawerOpen ? 'lg:pl-60' : 'lg:pl-16')}>
                {!isPos && (
                    <header className="sticky top-0 z-40 flex h-14 items-center gap-3 border-b border-[#e5e8ec] bg-white px-4 lg:px-6">
                        <button type="button" onClick={toggleDrawer} aria-label="Open menu" className="grid h-11 w-11 flex-none place-items-center rounded-lg hover:bg-[#f5f7f9] lg:hidden">
                            <Icon name="bars" />
                        </button>
                        <p className="min-w-0 flex-1 truncate text-sm font-medium">{pageTitle(pathname, nav)}</p>
                        {canSearchOrders && (
                            <form onSubmit={handleSearch} role="search" className="relative hidden md:block">
                                <Icon name="search" className="absolute left-3 top-3 h-4 w-4 text-[#5b6472]" />
                                <input value={search} onChange={(event) => setSearch(event.target.value)} aria-label="Search orders" placeholder="Search orders" className="h-10 w-60 rounded-lg border pl-9 pr-3 text-sm" />
                            </form>
                        )}
                        {user?.branches && user.branches.length > 1 && (
                            <BranchSelector branches={user.branches} value={selectedBranchId} onChange={setSelectedBranchId} className="w-40 sm:w-52" buttonClassName="py-1" />
                        )}
                    </header>
                )}
                {user && <Notices user={user} onStopView={handleLogout} />}
                <main className={isPos ? '' : 'p-4 lg:p-5'}>
                    <div key={`${pathname}:${selectedBranchId || 'all'}`} className={isPos ? '' : 'mx-auto max-w-[1500px]'}>
                        {children}
                    </div>
                </main>
            </div>
            {searchOpen && <MenuSearch nav={nav} onClose={() => setSearchOpen(false)} />}
        </div>
    );
}
