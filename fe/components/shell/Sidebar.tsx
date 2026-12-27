'use client';

import { useEffect, useId, useRef } from 'react';
import Link from 'next/link';
import BrandMark from '@/components/ui/BrandMark';
import UserAvatar from '@/components/ui/UserAvatar';
import { useAuthStore } from '@/lib/store/auth-store';
import { useSidebarStore } from '@/lib/store/sidebar-store';
import { UserRole } from '@/lib/types';
import { cn } from '@/lib/utils/cn';
import Icon from './Icon';
import { isActivePath, isItemActive, NavItem } from './navigation';

const ROLE_LABELS: Record<UserRole, string> = {
    [UserRole.ADMIN]: 'Administrator',
    [UserRole.SUPER_ADMIN]: 'Super Admin',
    [UserRole.MANAGER]: 'Manager',
    [UserRole.EMPLOYEE]: 'Staff',
};

const iconButton = 'grid h-10 w-10 flex-none place-items-center rounded-lg text-[#575757] hover:bg-[#f5f7f9] hover:text-brand-700';

const rowClass = (active: boolean) =>
    cn(
        'relative flex min-h-[38px] w-full items-center gap-3.5 rounded-lg px-3 text-left text-sm transition-colors hover:bg-brand-50 hover:text-brand-700',
        active ? 'bg-brand-50 font-medium text-brand-700' : 'text-[#575757]'
    );

/** The short bar on the left edge that marks the current page. */
const ActiveBar = () => <span aria-hidden="true" className="absolute left-0 top-1/4 h-1/2 w-1 rounded-r-full bg-brand-600" />;

const badgeFor = (item: NavItem, lowStockCount: number) => (item.href === '/staff/notifications' ? lowStockCount : 0);

/** A section that folds open to its pages. The section of the current page starts open. */
function NavSection({ item, pathname, onNavigate }: { item: NavItem; pathname: string; onNavigate: () => void }) {
    const listId = useId();
    const active = isItemActive(pathname, item);
    const open = useSidebarStore((state) => state.sections[item.name]) ?? active;
    const setSection = useSidebarStore((state) => state.setSection);

    // Arriving in a section that was closed by hand opens it again, so the current page is visible.
    useEffect(() => {
        if (active && useSidebarStore.getState().sections[item.name] === false) setSection(item.name, undefined);
    }, [active, item.name, setSection]);

    return (
        <div>
            <button type="button" aria-expanded={open} aria-controls={listId} onClick={() => setSection(item.name, !open)} className={rowClass(active)}>
                {active && <ActiveBar />}
                <Icon name={item.icon} />
                <span className="flex-1 truncate">{item.name}</span>
                <Icon name="chevron" className={cn('h-4 w-4 transition-transform duration-200 motion-reduce:transition-none', open ? '-rotate-90' : 'rotate-90')} />
            </button>
            <div
                id={listId}
                inert={!open}
                className={cn('grid transition-[grid-template-rows] duration-200 motion-reduce:transition-none', open ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]')}
            >
                <ul className="min-h-0 overflow-hidden">
                    {item.children?.map((child, index) => {
                        const current = isActivePath(pathname, child.href);
                        return (
                            <li key={child.href} className="relative first:pt-1">
                                {index > 0 && <span aria-hidden="true" className="absolute -top-[11px] left-5 h-[22px] w-px bg-[#d5dae1]" />}
                                <Link
                                    href={child.href}
                                    onClick={onNavigate}
                                    aria-current={current ? 'page' : undefined}
                                    className={cn(
                                        'group flex min-h-9 items-center gap-3 rounded-md pl-4 pr-3 text-[13px] transition-colors hover:bg-brand-50 hover:text-brand-700',
                                        current ? 'font-medium text-brand-700' : 'text-[#404040]'
                                    )}
                                >
                                    <span aria-hidden="true" className={cn('h-[9px] w-[9px] flex-none rounded-full border-2 border-white group-hover:bg-brand-600', current ? 'bg-brand-600 ring-1 ring-brand-600' : 'bg-[#a5adbd]')} />
                                    <span className="truncate">{child.name}</span>
                                </Link>
                            </li>
                        );
                    })}
                </ul>
            </div>
        </div>
    );
}

export interface SidebarProps {
    nav: NavItem[];
    pathname: string;
    lowStockCount: number;
    onNavigate: () => void;
    onSearch: () => void;
    onLogout: () => void;
    /** Folds the sidebar to icons, or closes it where it covers the page. */
    onCollapse: () => void;
    /** Covers the page on small screens. */
    overlay?: boolean;
    /** Folded to a narrow strip of icons. */
    rail?: boolean;
}

export default function Sidebar({ nav, pathname, lowStockCount, onNavigate, onSearch, onLogout, onCollapse, overlay = false, rail = false }: SidebarProps) {
    const user = useAuthStore((state) => state.user);
    const branch = useAuthStore((state) => state.user?.branches?.find((entry) => entry.id === state.selectedBranchId));
    const setSection = useSidebarStore((state) => state.setSection);
    const cafeName = user?.cafeName || 'Cafe Admin';
    const menu = useRef<HTMLElement>(null);

    // Keep the current page in sight in a long menu, once its section has finished opening.
    useEffect(() => {
        const timer = setTimeout(() => {
            const list = menu.current;
            const link = list?.querySelector('[aria-current="page"]');
            if (!list || !link) return;
            const view = list.getBoundingClientRect();
            const row = link.getBoundingClientRect();
            if (row.top < view.top) list.scrollTop -= view.top - row.top + 16;
            else if (row.bottom > view.bottom) list.scrollTop += row.bottom - view.bottom + 16;
        }, 250);
        return () => clearTimeout(timer);
    }, [pathname, rail]);

    if (rail) {
        return (
            <div className="flex h-full flex-col border-r border-[#e5e8ec] bg-white">
                <div className="grid h-14 flex-none place-items-center">
                    <BrandMark className="h-3.5 w-auto text-brand-600" />
                </div>
                <div className="flex flex-none flex-col items-center gap-2 pb-3">
                    <button type="button" onClick={onSearch} title="Search the menu (Ctrl+K)" aria-label="Search the menu" className={cn(iconButton, 'border border-[#e5e8ec]')}>
                        <Icon name="search" className="h-4 w-4" />
                    </button>
                    <div title={[cafeName, branch?.name].filter(Boolean).join(', ')}>
                        <UserAvatar imageUrl={branch?.imageUrl} name={cafeName} className="h-9 w-9 rounded-lg" textClassName="text-sm" sizes="36px" />
                    </div>
                </div>
                <nav ref={menu} aria-label="Main" className="flex-1 space-y-1.5 overflow-y-auto px-2 pb-4 [scrollbar-width:none]">
                    {nav.map((item) => {
                        const active = isItemActive(pathname, item);
                        const badge = badgeFor(item, lowStockCount);
                        const label = badge ? `${item.name}, ${badge} low on stock` : item.name;
                        const className = cn(rowClass(active), 'justify-center px-0');
                        const content = (
                            <>
                                {active && <ActiveBar />}
                                <Icon name={item.icon} />
                                {badge > 0 && <span className="absolute right-2.5 top-2 h-2 w-2 rounded-full bg-[#e5485d]" />}
                            </>
                        );
                        return item.href ? (
                            <Link key={item.href} href={item.href} title={label} aria-label={label} aria-current={active ? 'page' : undefined} className={className}>{content}</Link>
                        ) : (
                            <button
                                key={item.name}
                                type="button"
                                title={label}
                                aria-label={`Open ${label}`}
                                onClick={() => {
                                    setSection(item.name, true);
                                    onCollapse();
                                }}
                                className={className}
                            >
                                {content}
                            </button>
                        );
                    })}
                </nav>
                <div className="flex flex-none flex-col items-center gap-1 border-t border-[#e5e8ec] py-2">
                    <div title={user?.name}>
                        <UserAvatar imageUrl={user?.imageUrl} name={user?.name} className="h-9 w-9" textClassName="text-sm" sizes="36px" />
                    </div>
                    <button type="button" onClick={onLogout} title="Log out" aria-label="Log out" className={iconButton}>
                        <Icon name="logout" />
                    </button>
                </div>
            </div>
        );
    }

    return (
        <div className="flex h-full flex-col whitespace-nowrap border-r border-[#e5e8ec] bg-white">
            <div className="flex h-14 flex-none items-center justify-between pl-4 pr-2.5">
                <BrandMark className="h-6 w-auto text-brand-600" />
                <div className="flex overflow-hidden rounded-md border border-[#e5e8ec] text-[#111727]">
                    <button type="button" onClick={onSearch} title="Search the menu (Ctrl+K)" aria-label="Search the menu" className="grid h-9 w-9 place-items-center border-r border-[#e5e8ec] hover:bg-[#f5f7f9]">
                        <Icon name="search" className="h-4 w-4" />
                    </button>
                    <button type="button" onClick={onCollapse} title={overlay ? 'Close menu' : 'Collapse menu'} aria-label={overlay ? 'Close menu' : 'Collapse menu'} className="grid h-9 w-9 place-items-center hover:bg-[#f5f7f9]">
                        <Icon name={overlay ? 'close' : 'collapse'} className="h-4 w-4" />
                    </button>
                </div>
            </div>
            <nav ref={menu} aria-label="Main" className="sidebar-scroll flex-1 space-y-1.5 overflow-y-auto px-2 pb-6">
                <div className="mb-3 flex items-center gap-2.5 rounded-lg border border-[#e5e8ec] bg-[#f5f7f9] p-2.5">
                    <UserAvatar imageUrl={branch?.imageUrl} name={cafeName} className="h-9 w-9 flex-none rounded-lg" textClassName="text-sm" sizes="36px" />
                    <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-[#111727]" title={cafeName}>{cafeName}</p>
                        {branch && <p className="truncate text-xs text-[#5b6472]" title={branch.name}>{branch.name}</p>}
                    </div>
                </div>
                {nav.map((item) => {
                    if (!item.href) return <NavSection key={item.name} item={item} pathname={pathname} onNavigate={onNavigate} />;
                    const active = isItemActive(pathname, item);
                    const badge = badgeFor(item, lowStockCount);
                    return (
                        <Link key={item.href} href={item.href} onClick={onNavigate} aria-current={active ? 'page' : undefined} className={rowClass(active)}>
                            {active && <ActiveBar />}
                            <Icon name={item.icon} />
                            <span className="flex-1 truncate">{item.name}</span>
                            {badge > 0 && (
                                <span className="rounded-full bg-[#b42336] px-2 py-0.5 text-xs font-semibold text-white">
                                    {badge}<span className="sr-only"> low on stock</span>
                                </span>
                            )}
                        </Link>
                    );
                })}
            </nav>
            <div className="flex flex-none items-center gap-2.5 border-t border-[#e5e8ec] p-2.5">
                <UserAvatar imageUrl={user?.imageUrl} name={user?.name} className="h-9 w-9 flex-none" textClassName="text-sm" sizes="36px" />
                <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-[#111727]">{user?.name}</p>
                    <p className="truncate text-xs text-[#5b6472]">{user?.role && ROLE_LABELS[user.role]}</p>
                </div>
                <button type="button" onClick={onLogout} title="Log out" aria-label="Log out" className={iconButton}>
                    <Icon name="logout" />
                </button>
            </div>
        </div>
    );
}
