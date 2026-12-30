import apiClient from './api-client';

export interface DishProfit {
    id: string;
    name: string;
    isAvailable: boolean;
    price: number;
    cost: number;
    costBefore: number;
    /** Ingredients without a cost, so the profit is not known. */
    unknown: string[];
    risen: { name: string; percent: number }[];
    margin: number | null;
    profitEach: number | null;
    sold: number;
    profit: number | null;
    suggestedPrice: number | null;
}
export interface Profit {
    days: number;
    targetPercent: number;
    hasVat: boolean;
    rows: DishProfit[];
    totalProfit: number;
    withoutRecipe: { id: string; name: string; sold: number }[];
}
export interface BuyingRow {
    id: string;
    name: string;
    unit: string;
    stock: number;
    onTheWay: number;
    needed: number;
    buy: number;
    cost: number | null;
    supplier: { id: string; name: string; phone: string | null } | null;
    dishes: string[];
    urgent: boolean;
}
export interface Buying {
    from: string;
    to: string;
    rows: BuyingRow[];
    expected: { id: string; name: string; plates: number; hasRecipe: boolean }[];
    totalCost: number;
    historyDays: number;
    withoutRecipe: string[];
}
export interface Alerts {
    days: number;
    alerts: { id: string; level: 'high' | 'medium'; kind: 'CANCELLED' | 'DISCOUNT' | 'UNDONE' | 'CASH' | 'UNPAID'; title: string; text: string; at: string }[];
    people: { id: string; name: string; cancelled: number; cancelledValue: number; discounts: number; discountValue: number; undone: number; cashShort: number }[];
}
export interface AiSettings {
    morningSummary: boolean;
    language: 'en' | 'ne';
    /** Whether the server can send emails. */
    emailWorks: boolean;
}
export interface Assistant {
    isOn: boolean;
    /** null = no limit. */
    usage: { used: number; limit: number | null };
    settings: AiSettings;
    summary: string | null;
}
export interface Answer {
    answer: string;
    steps: string[];
    questions: string[];
}
export interface PhotoDish {
    name: string;
    category: string;
    /** 0 when the menu shows none, or it could not be read. */
    price: number;
    description: string;
    exists: boolean;
}

// The AI takes its time, and photos are big.
const SLOW = { timeout: 120_000 };

export const insightsService = {
    profit: async (branchId: string, target: number) => (await apiClient.get<Profit>('/insights/profit', { params: { branchId, target } })).data,
    buying: async (branchId: string, days: number) => (await apiClient.get<Buying>('/insights/buying', { params: { branchId, days } })).data,
    alerts: async (branchId: string, days: number) => (await apiClient.get<Alerts>('/insights/alerts', { params: { branchId, days } })).data,
    assistant: async () => (await apiClient.get<Assistant>('/insights/assistant')).data,
    ask: async (branchId: string, question: string, history: { question: string; answer: string }[]) => (await apiClient.post<Answer>('/insights/ask', { branchId, question, history }, SLOW)).data,
    makeSummary: async () => (await apiClient.post<{ summary: string }>('/insights/summary', {}, SLOW)).data.summary,
    saveSettings: async (settings: Pick<AiSettings, 'morningSummary' | 'language'>) => (await apiClient.put<AiSettings>('/insights/settings', settings)).data,
    readMenu: async (branchId: string, photos: Blob[]) => {
        const form = new FormData();
        form.append('branchId', branchId);
        photos.forEach((photo, index) => form.append('photos', photo, `menu-${index + 1}.jpg`));
        return (await apiClient.post<{ dishes: PhotoDish[] }>('/insights/menu-photo', form, { ...SLOW, headers: { 'Content-Type': 'multipart/form-data' } })).data.dishes;
    },
    saveMenu: async (branchId: string, dishes: Omit<PhotoDish, 'exists'>[]) => (await apiClient.post<{ added: number; skipped: number }>('/insights/menu-photo/save', { branchId, dishes })).data,
};
