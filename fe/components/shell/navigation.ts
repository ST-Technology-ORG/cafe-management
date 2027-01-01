import type { Permission } from '@/lib/api/settings-service';
import { userCan } from '@/lib/hooks/use-can';
import { User, UserRole } from '@/lib/types';
import { Feature, inPlan } from '@/lib/utils/features';
import type { IconName } from './Icon';

export interface NavChild {
    name: string;
    href: string;
    roles?: UserRole[];
    /** What the owner must have allowed this role to do. */
    needs?: Permission;
    /** What the cafe's plan must include. */
    feature?: Feature;
    /** The plan must include at least one of these. */
    anyFeature?: Feature[];
}

/** A page, or a section that folds open to show its pages. */
export interface NavItem {
    name: string;
    icon: IconName;
    roles: UserRole[];
    needs?: Permission;
    feature?: Feature;
    anyFeature?: Feature[];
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
    { name: 'AI Manager', href: '/admin/assistant', icon: 'spark', roles: admins, anyFeature: ['ai.ask', 'ai.summary'] },
    { name: 'POS / Order Taking', href: '/staff/orders', icon: 'pos', roles: everyone },
    { name: 'Orders', href: '/admin/orders', icon: 'orders', roles: managers },
    { name: 'Kitchen', href: '/staff/kitchen', icon: 'flame', roles: everyone },
    { name: 'Notifications', href: '/staff/notifications', icon: 'bell', roles: managers },
    {
        name: 'Menu',
        icon: 'menu',
        roles: managers,
        needs: 'menu',
        children: [
            { name: 'Menu Items', href: '/admin/menu' },
            { name: 'Categories', href: '/admin/category' },
            { name: 'Recipes', href: '/admin/recipes', feature: 'inventory.recipes' },
            { name: 'Offers & Coupons', href: '/admin/offers', feature: 'offers' },
        ],
    },
    {
        name: 'Tables & Bookings',
        icon: 'table',
        roles: managers,
        children: [
            { name: 'Tables', href: '/admin/tables' },
            { name: 'Reservations', href: '/admin/reservations', feature: 'reservations' },
        ],
    },
    {
        name: 'Inventory',
        icon: 'box',
        roles: managers,
        needs: 'stock',
        feature: 'inventory',
        children: [
            { name: 'Stock Items', href: '/admin/inventory' },
            { name: 'Purchases', href: '/admin/purchases', feature: 'inventory.purchases' },
            { name: 'Suppliers', href: '/admin/suppliers', feature: 'inventory.suppliers' },
        ],
    },
    {
        name: 'Accounting',
        icon: 'book',
        roles: managers,
        needs: 'accounting',
        children: [
            { name: 'Overview', href: '/admin/accounting/overview', feature: 'accounting' },
            { name: 'Payments', href: '/admin/payments' },
            { name: 'Expenses', href: '/admin/expenses', feature: 'accounting.expenses' },
            { name: 'Money Owed', href: '/admin/accounting/owed', feature: 'accounting.owed' },
            { name: 'Journal', href: '/admin/accounting/journal', feature: 'accounting.journal' },
            { name: 'Accounts', href: '/admin/accounting/accounts', feature: 'accounting.accounts' },
            { name: 'Financial Reports', href: '/admin/accounting/reports', feature: 'accounting.reports' },
            { name: 'Accounting Settings', href: '/admin/accounting/settings', feature: 'accounting', roles: admins },
        ],
    },
    {
        name: 'Insights',
        icon: 'trend',
        roles: managers,
        children: [
            { name: 'Profit per Dish', href: '/admin/profit', needs: 'reports', feature: 'profit.dishes' },
            { name: 'Buying List', href: '/admin/buying', needs: 'stock', feature: 'profit.buying' },
            { name: 'Things to Check', href: '/admin/alerts', roles: admins, feature: 'alerts' },
        ],
    },
    { name: 'Sales Reports', href: '/admin/reports', icon: 'chart', roles: managers, needs: 'reports', feature: 'reports.sales' },
    { name: 'Customers', href: '/admin/customers', icon: 'users', roles: managers, needs: 'reports', feature: 'reports.customers' },
    { name: 'Loyalty', href: '/admin/loyalty', icon: 'gift', roles: managers, needs: 'loyalty', feature: 'loyalty' },
    { name: 'Staff', href: '/admin/employees', icon: 'staff', roles: managers, needs: 'staff' },
    { name: 'Branches', href: '/admin/branches', icon: 'shop', roles: admins },
    {
        name: 'Settings',
        icon: 'gear',
        roles: managers,
        children: [
            { name: 'Bills & Printing', href: '/admin/settings/printing', needs: 'printing' },
            { name: 'User Roles', href: '/admin/settings/roles', feature: 'roles', roles: admins },
            { name: 'Activity Log', href: '/admin/settings/activity', feature: 'activityLog', roles: admins },
            { name: 'Plan & Billing', href: '/admin/settings/billing', roles: admins },
        ],
    },
];

type Viewer = Pick<User, 'role' | 'permissions' | 'features'> | null | undefined;
const mayOpen = (viewer: Viewer, { roles, needs, feature, anyFeature }: Pick<NavChild, 'roles' | 'needs' | 'feature' | 'anyFeature'>) =>
    Boolean(viewer && (!roles || roles.includes(viewer.role)) && (!needs || userCan(viewer, needs)) && (!feature || inPlan(viewer, feature)) && (!anyFeature || inPlan(viewer, ...anyFeature)));

export const navigationFor = (viewer: Viewer): NavItem[] =>
    items
        .filter((item) => mayOpen(viewer, item))
        .map((item) => ({ ...item, children: item.children?.filter((child) => mayOpen(viewer, child)) }))
        .filter((item) => item.href || item.children?.length);

const isOpen = (pathname: string, viewer: Viewer) => navigationFor(viewer).some((item) => isItemActive(pathname, item));

/** Whether this page is in the menu, but not for this person: because of the plan, or of their role. */
export const closedBecause = (pathname: string, viewer: Viewer): 'plan' | 'role' | null => {
    const covers = (href?: string) => Boolean(href && isActivePath(pathname, href));
    const known = items.some((item) => covers(item.href) || item.children?.some((child) => covers(child.href)));
    if (!known || isOpen(pathname, viewer)) return null;
    return isOpen(pathname, viewer && { ...viewer, features: undefined }) ? 'plan' : 'role';
};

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
