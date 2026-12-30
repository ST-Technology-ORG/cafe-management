import type { User } from '@/lib/types';

/** What a plan can include or leave out. The server has the same list in utils/features.ts, and the final say. */
export const FEATURES = [
    { key: 'qrOrdering', name: 'QR ordering', text: 'Customers order on their phone from the QR menu. Without it they can only read the menu' },
    { key: 'voice', name: 'Voice assistant', text: 'Customers order by talking. Needs QR ordering' },
    { key: 'reservations', name: 'Reservations', text: 'Table bookings' },
    { key: 'offers', name: 'Offers and coupons', text: 'Discount codes on the bill' },
    { key: 'loyalty', name: 'Stamp cards', text: 'Stamps and rewards for regular customers' },
    { key: 'inventory', name: 'Stock and recipes', text: 'Stock items, purchases, suppliers, recipes and low stock warnings' },
    { key: 'accounting', name: 'Accounting', text: 'Books, expenses, money owed and financial reports' },
    { key: 'reports', name: 'Sales reports and customers', text: 'Detailed reports and the customer list. The dashboard is in every plan' },
    { key: 'profit', name: 'Profit and buying list', text: 'What each dish earns, better prices, and what to buy for the next days. Needs stock and recipes' },
    { key: 'alerts', name: 'Theft and mistake alerts', text: 'Unusual cancellations, discounts, undone payments and missing cash' },
    { key: 'ai', name: 'AI manager', text: 'Questions about the cafe, a morning summary, and the menu from a photo. Set the monthly limit above' },
    { key: 'roles', name: 'User roles', text: 'The owner decides what managers and staff may do' },
    { key: 'activityLog', name: 'Activity log', text: 'Who did what in the cafe' },
] as const;
export type Feature = (typeof FEATURES)[number]['key'];

export const inPlan = (user: Pick<User, 'features'> | null | undefined, feature: Feature) => !user?.features || user.features.includes(feature);
export const namesOf = (features: string[]) => FEATURES.filter(({ key }) => features.includes(key)).map(({ name }) => name);
export const missingFrom = (features: string[]) => FEATURES.filter(({ key }) => !features.includes(key)).map(({ name }) => name);
