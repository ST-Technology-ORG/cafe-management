import { UserRole } from '@/lib/types';
import type { IconName } from './Icon';

export interface NavChild {
    name: string;
    href: string;
    roles?: UserRole[];
}

/** A page, or a section that folds open to show its pages. */
export interface NavItem {
    name: string;
    icon: IconName;
    roles: UserRole[];
    href?: string;
    children?: NavChild[];
}

const { ADMIN, SUPER_ADMIN, MANAGER, EMPLOYEE } = UserRole;
const admins = [ADMIN, SUPER_ADMIN];
const managers = [...admins, MANAGER];
const everyone = [...managers, EMPLOYEE];

const items: NavItem[] = [
    { name: 'Dashboard', href: '/admin', icon: 'home', roles: admins },
    { name: 'Dashboard', href: '/staff', icon: 'home', roles: [MANAGER, EMPLOYEE] },
    { name: 'POS / Order Taking', href: '/staff/orders', icon: 'pos', roles: everyone },
    { name: 'Orders', href: '/admin/orders', icon: 'orders', roles: managers },
    { name: 'Kitchen', href: '/staff/kitchen', icon: 'flame', roles: everyone },
    { name: 'Collect Payment', href: '/staff/payments', icon: 'cash', roles: everyone },
    { name: 'Notifications', href: '/staff/notifications', icon: 'bell', roles: managers },
    {
        name: 'Menu',
        icon: 'menu',
        roles: managers,
        children: [
            { name: 'Menu Items', href: '/admin/menu' },
            { name: 'Categories', href: '/admin/category' },
            { name: 'Recipes', href: '/admin/recipes' },
            { name: 'Offers & Coupons', href: '/admin/offers' },
        ],
    },
    {
        name: 'Tables & Bookings',
        icon: 'table',
        roles: managers,
        children: [
            { name: 'Tables', href: '/admin/tables' },
            { name: 'Reservations', href: '/admin/reservations' },
        ],
    },
    {
        name: 'Inventory',
        icon: 'box',
        roles: managers,
        children: [
            { name: 'Stock Items', href: '/admin/inventory' },
            { name: 'Purchases', href: '/admin/purchases' },
            { name: 'Suppliers', href: '/admin/suppliers' },
        ],
    },
    {
        name: 'Accounting',
        icon: 'book',
        roles: managers,
        children: [
            { name: 'Overview', href: '/admin/accounting/overview' },
            { name: 'Payments', href: '/admin/payments' },
            { name: 'Expenses', href: '/admin/expenses' },
            { name: 'Money Owed', href: '/admin/accounting/owed' },
            { name: 'Journal', href: '/admin/accounting/journal' },
            { name: 'Accounts', href: '/admin/accounting/accounts' },
            { name: 'Financial Reports', href: '/admin/accounting/reports' },
            { name: 'Accounting Settings', href: '/admin/accounting/settings', roles: admins },
        ],
    },
    { name: 'Sales Reports', href: '/admin/reports', icon: 'chart', roles: managers },
    { name: 'Customers', href: '/admin/customers', icon: 'users', roles: managers },
    { name: 'Staff', href: '/admin/employees', icon: 'staff', roles: managers },
    { name: 'Branches', href: '/admin/branches', icon: 'shop', roles: admins },
];

export const navigationFor = (role?: UserRole): NavItem[] =>
    items
        .filter((item) => role && item.roles.includes(role))
        .map((item) => ({ ...item, children: item.children?.filter((child) => !child.roles || (role && child.roles.includes(role))) }));

export const isActivePath = (pathname: string, href: string) =>
    href === '/admin' || href === '/staff'
        ? pathname === href
        : pathname === href || pathname.startsWith(`${href}/`);

export const isItemActive = (pathname: string, item: NavItem) =>
    Boolean(item.href && isActivePath(pathname, item.href)) || Boolean(item.children?.some((child) => isActivePath(pathname, child.href)));

export const pageTitle = (pathname: string, nav: NavItem[]) => {
    const item = nav.find((entry) => isItemActive(pathname, entry));
    return item?.children?.find((child) => isActivePath(pathname, child.href))?.name ?? item?.name ?? '';
};

/** Every page in the menu as one flat list, for the menu search. */
export const allPages = (nav: NavItem[]) =>
    nav.flatMap((item) => [
        ...(item.href ? [{ name: item.name, href: item.href, icon: item.icon, section: undefined as string | undefined }] : []),
        ...(item.children ?? []).map((child) => ({ name: child.name, href: child.href, icon: item.icon, section: item.name as string | undefined })),
    ]);
