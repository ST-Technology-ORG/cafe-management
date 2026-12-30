import apiClient from './api-client';

export type RewardType = 'ITEM' | 'AMOUNT' | 'PERCENT';

export interface LoyaltyProgram {
    isActive: boolean;
    stampsNeeded: number;
    minSpend: number;
    rewardType: RewardType;
    rewardValue: number;
    rewardItem: string | null;
    /** "Free Coffee" or "Rs. 100 off" */
    rewardName: string;
}

export interface LoyaltyCard {
    id: string;
    phone: string;
    name: string | null;
    stamps: number;
    rewardsUsed: number;
    updatedAt: string;
}

export interface LoyaltyEvent {
    id: string;
    kind: 'BILL' | 'MANUAL';
    earned: number;
    used: number;
    note: string | null;
    undoneAt: string | null;
    createdAt: string;
}

/** What a customer's card means for one bill. */
export interface LoyaltyPreview {
    program: LoyaltyProgram;
    card: { name: string | null; stamps: number } | null;
    reward: number;
    canUse: boolean;
    reason: string | null;
}

export interface BillLoyalty {
    phone: string;
    name?: string;
    useReward: boolean;
}

export const loyaltyService = {
    async program(): Promise<LoyaltyProgram> {
        return (await apiClient.get<LoyaltyProgram>('/loyalty/program')).data;
    },
    async saveProgram(program: Omit<LoyaltyProgram, 'rewardName'>): Promise<LoyaltyProgram> {
        return (await apiClient.put<LoyaltyProgram>('/loyalty/program', program)).data;
    },
    async cards(search: string): Promise<{ program: LoyaltyProgram; count: number; ready: number; rewardsUsed: number; cards: LoyaltyCard[] }> {
        return (await apiClient.get('/loyalty/cards', { params: search ? { search } : {} })).data;
    },
    async openCard(phone: string, name: string): Promise<LoyaltyCard> {
        return (await apiClient.post<LoyaltyCard>('/loyalty/cards', { phone, name })).data;
    },
    async history(cardId: string): Promise<LoyaltyEvent[]> {
        return (await apiClient.get<LoyaltyEvent[]>(`/loyalty/cards/${cardId}/history`)).data;
    },
    async addStamps(cardId: string, stamps: number, note: string): Promise<LoyaltyCard> {
        return (await apiClient.post<LoyaltyCard>(`/loyalty/cards/${cardId}/stamps`, { stamps, note })).data;
    },
    async preview(orderIds: string[], phone: string, discountPercentage?: number, offerCode?: string): Promise<LoyaltyPreview> {
        return (await apiClient.post<LoyaltyPreview>('/staff/bills/loyalty', { orderIds, phone, discountPercentage, offerCode })).data;
    },
};
