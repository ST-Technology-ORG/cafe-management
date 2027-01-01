import type { User } from '@/lib/types';

interface Entry { key: string; name: string; text: string }
interface Module extends Entry {
    /** Pages that can be left out by themselves. */
    parts?: readonly Entry[];
    /** What stays when every part is out. Without this, a module is nothing but its parts. */
    always?: string;
}

/** What a plan can include or leave out. The server has the same list in utils/features.ts, and the final say. */
const LIST = [
    { key: 'qrOrdering', name: 'QR ordering', text: 'Customers order on their phone from the QR menu. Without it they can only read the menu' },
    { key: 'voice', name: 'Voice assistant', text: 'Customers order by talking. Needs QR ordering' },
    { key: 'reservations', name: 'Reservations', text: 'Table bookings' },
    { key: 'offers', name: 'Offers and coupons', text: 'Discount codes on the bill' },
    { key: 'loyalty', name: 'Stamp cards', text: 'Stamps and rewards for regular customers' },
    {
        key: 'inventory', name: 'Stock and recipes', text: 'What is in the store room, and what goes into each dish', always: 'stock items and low stock warnings',
        parts: [
            { key: 'inventory.purchases', name: 'Purchases', text: 'Orders to suppliers and what was received' },
            { key: 'inventory.suppliers', name: 'Suppliers', text: 'Who the cafe buys from' },
            { key: 'inventory.recipes', name: 'Recipes', text: 'What each dish uses' },
        ],
    },
    {
        key: 'accounting', name: 'Accounting', text: 'The books of the cafe', always: 'the overview, counting and recording money, and the settings',
        parts: [
            { key: 'accounting.expenses', name: 'Expenses', text: 'Rent, wages and bills' },
            { key: 'accounting.owed', name: 'Money owed', text: 'What customers still have to pay, and what suppliers are owed' },
            { key: 'accounting.journal', name: 'Journal', text: 'Every entry in the books' },
            { key: 'accounting.accounts', name: 'Accounts', text: 'The list of accounts, and what happened in each' },
            { key: 'accounting.reports', name: 'Financial reports', text: 'Profit and loss, balance sheet, cash flow, trial balance and VAT' },
        ],
    },
    {
        key: 'reports', name: 'Sales reports and customers', text: 'The dashboard is in every plan',
        parts: [
            { key: 'reports.sales', name: 'Sales reports', text: 'Detailed sales reports' },
            { key: 'reports.customers', name: 'Customers', text: 'The customer list' },
        ],
    },
    {
        key: 'profit', name: 'Profit and buying list', text: 'Needs stock and recipes',
        parts: [
            { key: 'profit.dishes', name: 'Profit per dish', text: 'What each dish earns, and better prices' },
            { key: 'profit.buying', name: 'Buying list', text: 'What to buy for the next days' },
        ],
    },
    { key: 'alerts', name: 'Theft and mistake alerts', text: 'Unusual cancellations, discounts, undone payments and missing cash' },
    {
        key: 'ai', name: 'AI manager', text: 'Set the monthly limit above',
        parts: [
            { key: 'ai.ask', name: 'AI questions', text: 'The owner asks about the cafe' },
            { key: 'ai.summary', name: 'Morning summary', text: 'On the page or by email. Does not count towards the monthly limit' },
            { key: 'ai.menuPhoto', name: 'Menu from a photo', text: 'The AI reads a paper menu' },
        ],
    },
    { key: 'roles', name: 'User roles', text: 'The owner decides what managers and staff may do' },
    { key: 'activityLog', name: 'Activity log', text: 'Who did what in the cafe' },
] as const satisfies readonly Module[];
type Listed = (typeof LIST)[number];
export type Feature = Listed['key'] | Extract<Listed, { parts: unknown }>['parts'][number]['key'];

export const FEATURES: readonly Module[] = LIST;
const partKeys = (entry: Module) => (entry.parts ?? []).map(({ key }) => key);
export const FEATURE_KEYS = FEATURES.flatMap((entry) => [entry.key, ...partKeys(entry)]);

/** Whether the plan has at least one of these. */
export const inPlan = (user: Pick<User, 'features'> | null | undefined, ...anyOf: Feature[]) => !user?.features || anyOf.some((key) => user.features!.includes(key));

/** Ticks or unticks a module with all its parts, or one part. */
export const toggleFeature = (features: string[], entry: Module, key: string) => {
    const parts = partKeys(entry);
    const adding = !features.includes(key);
    if (key === entry.key) {
        const rest = features.filter((other) => other !== key && !parts.includes(other));
        return adding ? [...rest, key, ...parts] : rest;
    }
    if (adding) return [...new Set([...features, entry.key, key])];
    const left = features.filter((other) => other !== key);
    return entry.always || parts.some((part) => left.includes(part)) ? left : left.filter((other) => other !== entry.key);
};

/** Names of these features. A module that is among them stands for its parts. */
export const namesOf = (features: string[]) =>
    FEATURES.flatMap((entry) => (features.includes(entry.key) ? [entry.name] : (entry.parts ?? []).filter(({ key }) => features.includes(key)).map(({ name }) => name)));
export const missingFrom = (features: string[]) => namesOf(FEATURE_KEYS.filter((key) => !features.includes(key)));
/** "All", or "9 of 13, 2 in part". */
export const countText = (features: string[]) => {
    const on = FEATURES.filter(({ key }) => features.includes(key));
    const partial = on.filter((entry) => partKeys(entry).some((key) => !features.includes(key))).length;
    return on.length === FEATURES.length && !partial ? 'All' : `${on.length} of ${FEATURES.length}${partial ? `, ${partial} in part` : ''}`;
};
