import { LoyaltyProgram, Prisma } from '@prisma/client';
import prisma from '../../config/database';
import { hasFeature } from '../../utils/features';

export const REWARD_TYPES = ['ITEM', 'AMOUNT', 'PERCENT'] as const;
type RewardType = (typeof REWARD_TYPES)[number];

export interface Program {
    isActive: boolean;
    stampsNeeded: number;
    minSpend: number;
    rewardType: RewardType;
    rewardValue: number;
    rewardItem: string | null;
    rewardName: string;
}

const paisa = (value: unknown) => Math.round(Number(value) * 100);

const rewardName = (type: string, value: number, item: string | null) =>
    type === 'ITEM' ? `Free ${item ?? 'item'}` : type === 'PERCENT' ? `${value}% off` : `Rs. ${value} off`;

const present = (row: LoyaltyProgram | null): Program => {
    const type = REWARD_TYPES.find((entry) => entry === row?.rewardType) ?? 'ITEM';
    const value = Number(row?.rewardValue ?? 0);
    return {
        isActive: row?.isActive ?? false,
        stampsNeeded: row?.stampsNeeded ?? 10,
        minSpend: Number(row?.minSpend ?? 0),
        rewardType: type,
        rewardValue: value,
        rewardItem: row?.rewardItem ?? null,
        rewardName: rewardName(type, value, row?.rewardItem ?? null),
    };
};

/** The same person types their number in different ways, so it is kept as plain digits without Nepal's 977. */
export const cleanPhone = (value: unknown) => {
    const digits = String(value ?? '').replace(/\D/g, '');
    const phone = digits.length === 13 && digits.startsWith('977') ? digits.slice(3) : digits;
    if (phone.length < 7 || phone.length > 15) throw new Error('Enter the full phone number');
    return phone;
};

const cleanName = (value: unknown) => (typeof value === 'string' && value.trim() ? value.trim().slice(0, 80) : null);

export interface BillOrder {
    id: string;
    subtotalAmount: number;
    totalAmount: number;
    discountAmount: number;
    discountPercentage: number;
    lines: { name: string; price: number }[];
}

/** What the reward takes off this bill, in rupees; 0 when a free dish is not on it. */
export const rewardAmount = (program: Pick<Program, 'rewardType' | 'rewardValue' | 'rewardItem'>, orders: BillOrder[]) => {
    const total = orders.reduce((sum, order) => sum + paisa(order.totalAmount), 0);
    if (program.rewardType === 'AMOUNT') return Math.min(paisa(program.rewardValue), total) / 100;
    if (program.rewardType === 'PERCENT') return Math.min(Math.round((total * program.rewardValue) / 100), total) / 100;
    const wanted = (program.rewardItem ?? '').trim().toLowerCase();
    if (!wanted) return 0;
    // One plate free: the dearest, at the price left after the order's own discount.
    const prices = orders.flatMap((order) => {
        const kept = order.subtotalAmount > 0 ? order.totalAmount / order.subtotalAmount : 0;
        return order.lines.filter((line) => line.name.trim().toLowerCase() === wanted).map((line) => Math.round(paisa(line.price) * kept));
    });
    return Math.min(Math.max(0, ...prices), total) / 100;
};

/** Splits the reward over the orders of the bill, to the paisa, in step with what each still costs. */
export const spreadReward = (orders: Pick<BillOrder, 'totalAmount'>[], reward: number) => {
    const total = orders.reduce((sum, order) => sum + paisa(order.totalAmount), 0);
    let before = 0;
    let given = 0;
    return orders.map((order) => {
        before += paisa(order.totalAmount);
        const upToHere = total ? Math.floor((paisa(reward) * before) / total) : 0;
        const share = upToHere - given;
        given = upToHere;
        return share / 100;
    });
};

export class LoyaltyService {
    /** Off as well while the plan has no stamp cards. The cards keep their stamps. */
    private static async current(tenantId: string, tx: Prisma.TransactionClient) {
        const program = present(await tx.loyaltyProgram.findUnique({ where: { tenantId } }));
        return { ...program, isActive: program.isActive && (await hasFeature(tenantId, 'loyalty', tx)) };
    }

    static async program(tenantId: string) {
        return this.current(tenantId, prisma);
    }

    static async saveProgram(tenantId: string, body: Record<string, unknown>) {
        const stampsNeeded = Number(body.stampsNeeded);
        if (!Number.isInteger(stampsNeeded) || stampsNeeded < 2 || stampsNeeded > 50) throw new Error('A card can have 2 to 50 stamps');
        const minSpend = Number(body.minSpend || 0);
        if (!Number.isFinite(minSpend) || minSpend < 0 || minSpend > 1_000_000) throw new Error('The smallest bill is not valid');
        const type = REWARD_TYPES.find((entry) => entry === body.rewardType);
        if (!type) throw new Error('Choose a reward');
        const rewardItem = typeof body.rewardItem === 'string' ? body.rewardItem.trim().slice(0, 120) : '';
        const rewardValue = type === 'ITEM' ? 0 : Number(body.rewardValue);
        if (type === 'ITEM') {
            if (!rewardItem) throw new Error('Choose the dish that is free');
            const dish = await prisma.menuItem.findFirst({ where: { tenantId, name: { equals: rewardItem, mode: 'insensitive' } }, select: { id: true } });
            if (!dish) throw new Error('That dish is not on your menu');
        } else if (!Number.isFinite(rewardValue) || rewardValue <= 0 || rewardValue > (type === 'PERCENT' ? 100 : 1_000_000)) {
            throw new Error(type === 'PERCENT' ? 'Enter a reward from 1 to 100%' : 'Enter how many rupees off');
        }
        const data = { isActive: body.isActive === true, stampsNeeded, minSpend, rewardType: type, rewardValue, rewardItem: type === 'ITEM' ? rewardItem : null };
        return present(await prisma.loyaltyProgram.upsert({ where: { tenantId }, create: { tenantId, ...data }, update: data }));
    }

    static async cards(tenantId: string, search?: unknown) {
        const term = typeof search === 'string' ? search.trim().slice(0, 60) : '';
        const digits = term.replace(/\D/g, '');
        const [cards, count, program, used] = await Promise.all([
            prisma.loyaltyCard.findMany({
                where: { tenantId, ...(term && { OR: [{ name: { contains: term, mode: 'insensitive' as const } }, ...(digits ? [{ phone: { contains: digits } }] : [])] }) },
                orderBy: { updatedAt: 'desc' },
                take: 200,
            }),
            prisma.loyaltyCard.count({ where: { tenantId } }),
            this.program(tenantId),
            prisma.loyaltyCard.aggregate({ where: { tenantId }, _sum: { rewardsUsed: true } }),
        ]);
        const ready = await prisma.loyaltyCard.count({ where: { tenantId, stamps: { gte: program.stampsNeeded } } });
        return { program, count, ready, rewardsUsed: used._sum.rewardsUsed ?? 0, cards };
    }

    static async history(tenantId: string, cardId: string) {
        return prisma.loyaltyEvent.findMany({
            where: { tenantId, cardId },
            orderBy: { createdAt: 'desc' },
            take: 100,
            select: { id: true, kind: true, earned: true, used: true, note: true, undoneAt: true, createdAt: true },
        });
    }

    /** Opens a card, or finds the one this number already has. */
    static async openCard(tenantId: string, body: { phone?: unknown; name?: unknown }) {
        const phone = cleanPhone(body.phone);
        const name = cleanName(body.name);
        return prisma.loyaltyCard.upsert({
            where: { tenantId_phone: { tenantId, phone } },
            create: { tenantId, phone, name },
            update: name ? { name } : {},
        });
    }

    /** Stamps given or taken by hand, for example to carry over a paper card. */
    static async adjust(tenantId: string, cardId: string, body: { stamps?: unknown; note?: unknown }, userId: string) {
        const stamps = Number(body.stamps);
        if (!Number.isInteger(stamps) || stamps === 0 || Math.abs(stamps) > 50) throw new Error('Enter 1 to 50 stamps to add or take away');
        const note = typeof body.note === 'string' ? body.note.trim().slice(0, 200) || null : null;
        return prisma.$transaction(async (tx) => {
            const { count } = await tx.loyaltyCard.updateMany({
                where: { id: cardId, tenantId, ...(stamps < 0 && { stamps: { gte: -stamps } }) },
                data: { stamps: { increment: stamps } },
            });
            if (count === 0) throw new Error((await tx.loyaltyCard.count({ where: { id: cardId, tenantId } })) ? 'The card does not have that many stamps' : 'Card not found');
            await tx.loyaltyEvent.create({ data: { tenantId, cardId, kind: 'MANUAL', earned: Math.max(stamps, 0), used: Math.max(-stamps, 0), note, userId } });
            return tx.loyaltyCard.findUniqueOrThrow({ where: { id: cardId } });
        });
    }

    /** What a customer's card means for a bill that is about to be paid. Changes nothing. */
    static async preview(tenantId: string, phone: unknown, orders: BillOrder[]) {
        const program = await this.program(tenantId);
        if (!program.isActive) return { program, card: null, reward: 0, canUse: false, reason: null };
        const card = await prisma.loyaltyCard.findUnique({ where: { tenantId_phone: { tenantId, phone: cleanPhone(phone) } }, select: { name: true, stamps: true } });
        const full = (card?.stamps ?? 0) >= program.stampsNeeded;
        const reward = full ? rewardAmount(program, orders) : 0;
        const reason = full && reward === 0 ? (program.rewardType === 'ITEM' ? `Add ${program.rewardItem} to the bill to use the reward.` : 'There is nothing left to pay on this bill.') : null;
        return { program, card, reward, canUse: full && reward > 0, reason };
    }

    /**
     * Gives the stamp for a paid bill and takes the stamps for its reward, inside the payment itself.
     * Returns what each order gets off, in the same order.
     */
    static async settleBill(
        tx: Prisma.TransactionClient,
        tenantId: string,
        customer: { phone: unknown; name?: unknown; useReward?: boolean },
        orders: BillOrder[],
        userId: string
    ) {
        const nothing = { eventId: null as string | null, phone: null as string | null, name: null as string | null, shares: orders.map(() => 0) };
        const program = await this.current(tenantId, tx);
        if (!program.isActive) {
            if (customer.useReward) throw new Error('Stamp cards are switched off');
            return nothing;
        }
        const phone = cleanPhone(customer.phone);
        const name = cleanName(customer.name);
        const card = await tx.loyaltyCard.upsert({
            where: { tenantId_phone: { tenantId, phone } },
            create: { tenantId, phone, name },
            update: {},
        });
        if (name && !card.name) await tx.loyaltyCard.update({ where: { id: card.id }, data: { name } });

        const reward = customer.useReward ? rewardAmount(program, orders) : 0;
        if (customer.useReward) {
            if (reward <= 0) throw new Error(program.rewardType === 'ITEM' ? `Add ${program.rewardItem} to the bill to use the reward` : 'There is nothing left to pay on this bill');
            // The condition is in the update itself, so a full card cannot be used on two bills at once.
            const { count } = await tx.loyaltyCard.updateMany({
                where: { id: card.id, stamps: { gte: program.stampsNeeded } },
                data: { stamps: { decrement: program.stampsNeeded }, rewardsUsed: { increment: 1 } },
            });
            if (count === 0) throw new Error('This card is not full yet');
        }
        const paid = orders.reduce((sum, order) => sum + paisa(order.totalAmount), 0) - paisa(reward);
        const earned = paid > 0 && paid >= paisa(program.minSpend) ? 1 : 0;
        const used = customer.useReward ? program.stampsNeeded : 0;
        if (!earned && !used) return { ...nothing, phone, name };
        if (earned) await tx.loyaltyCard.update({ where: { id: card.id }, data: { stamps: { increment: 1 } } });
        const event = await tx.loyaltyEvent.create({
            data: { tenantId, cardId: card.id, kind: 'BILL', earned, used, userId, note: used ? program.rewardName : null },
        });
        return { eventId: event.id, phone, name, shares: spreadReward(orders, reward) };
    }

    /** Puts the card back as it was before a bill whose payment is being undone. */
    static async undoBill(tx: Prisma.TransactionClient, tenantId: string, eventId: string) {
        const { count } = await tx.loyaltyEvent.updateMany({ where: { id: eventId, tenantId, undoneAt: null }, data: { undoneAt: new Date() } });
        if (count === 0) return;
        const { cardId, earned, used } = await tx.loyaltyEvent.findUniqueOrThrow({ where: { id: eventId } });
        await tx.$queryRaw`SELECT 1 FROM "LoyaltyCard" WHERE "id" = ${cardId} FOR UPDATE`;
        const card = await tx.loyaltyCard.findUniqueOrThrow({ where: { id: cardId } });
        // The stamp may already have gone into a later reward: a card never goes below zero.
        await tx.loyaltyCard.update({
            where: { id: cardId },
            data: { stamps: Math.max(card.stamps - earned + used, 0), ...(used > 0 && { rewardsUsed: { decrement: 1 } }) },
        });
    }
}
