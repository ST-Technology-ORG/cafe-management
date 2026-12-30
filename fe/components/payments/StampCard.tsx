'use client';

import { useState } from 'react';
import StampRow from '@/components/loyalty/StampRow';
import { loyaltyService } from '@/lib/api/loyalty-service';
import { useLoad } from '@/lib/hooks/use-load';
import { formatRs } from '@/lib/utils/currency';

const isPhone = (phone: string) => /^\d{7,15}$/.test(phone.replace(/\D/g, ''));

/** The stamp card of the customer who is paying: looks it up by phone number and works out the reward for this bill. */
export function useStampCard(orderIds: string[], percent: number | undefined, knownPhone: string, offerCode?: string) {
    const [phone, setPhone] = useState(knownPhone);
    // Only complete numbers are looked up.
    const [lookup, setLookup] = useState(isPhone(knownPhone) ? knownPhone : '');
    const [name, setName] = useState('');
    const [wantsReward, setWantsReward] = useState(false);
    const { data: program } = useLoad(() => loyaltyService.program(), []);
    const active = Boolean(program?.isActive);
    const key = active && lookup && orderIds.length ? [lookup, percent, offerCode, ...orderIds].join() : '';
    const { data, failed } = useLoad(async () => (key ? { key, ...(await loyaltyService.preview(orderIds, lookup, percent, offerCode)) } : null), [key]);
    // An answer for another number, discount, coupon or choice of orders is never used.
    const found = key && data?.key === key ? data : null;
    const useReward = wantsReward && Boolean(found?.canUse);

    return {
        program: active ? program : null,
        phone,
        name,
        found,
        failed: Boolean(key) && !found && failed,
        /** The price is not certain until the reward is worked out again. */
        waiting: wantsReward && Boolean(key) && !found && !failed,
        useReward,
        reward: useReward && found ? found.reward : 0,
        forBill: active && isPhone(phone) ? { phone, name, useReward } : undefined,
        setName,
        setWantsReward,
        typePhone: (text: string) => {
            setPhone(text);
            setWantsReward(false);
            // Nepali mobile numbers have 10 digits; others are looked up when leaving the field.
            const digits = text.replace(/\D/g, '').length;
            setLookup(digits === 10 || digits === 13 ? text : '');
        },
        leavePhone: () => isPhone(phone) && setLookup(phone),
    };
}

export default function StampCard({ card }: { card: ReturnType<typeof useStampCard> }) {
    const { program, found } = card;
    if (!program) return null;
    return (
        <section>
            <h3 className="mb-2 text-sm font-semibold">Stamp card</h3>
            <div className="flex gap-2">
                <input type="tel" value={card.phone} onChange={(event) => card.typePhone(event.target.value)} onBlur={card.leavePhone} placeholder="Customer's phone number" aria-label="Customer's phone number for the stamp card" className="h-11 min-w-0 flex-1 rounded-lg border border-gray-300 px-3 text-sm" />
                {found && !found.card?.name && (
                    <input value={card.name} onChange={(event) => card.setName(event.target.value)} placeholder="Name (optional)" aria-label="Customer's name" maxLength={80} className="h-11 min-w-0 flex-1 rounded-lg border border-gray-300 px-3 text-sm" />
                )}
            </div>
            {card.failed && <p className="mt-2 text-sm text-[#b42336]">The stamp card could not be loaded. You can still take the payment.</p>}
            {found ? (
                <div className="mt-2 rounded-lg bg-[#f5f7f9] p-3 text-sm">
                    <p className="mb-2 font-medium">
                        {found.card ? `${found.card.name ? `${found.card.name}, ` : ''}${found.card.stamps} of ${program.stampsNeeded} stamps` : 'No card yet. It opens with this payment.'}
                    </p>
                    <StampRow stamps={found.card?.stamps ?? 0} needed={program.stampsNeeded} />
                    {found.canUse && (
                        <label className="mt-3 flex min-h-11 cursor-pointer items-center gap-3 rounded-lg border border-[#15703f] bg-[#d6f2e1] px-3 font-semibold text-[#14603a]">
                            <input type="checkbox" checked={card.useReward} onChange={(event) => card.setWantsReward(event.target.checked)} className="h-4 w-4" />
                            <span className="flex-1">Use the reward: {program.rewardName}</span>
                            <span className="tabular-nums">-{formatRs(found.reward)}</span>
                        </label>
                    )}
                    {found.reason && <p className="mt-2 text-[#8a5300]">{found.reason}</p>}
                </div>
            ) : program.minSpend > 0 && <p className="mt-1.5 text-[13px] text-[#5b6472]">Bills from {formatRs(program.minSpend)} get a stamp.</p>}
        </section>
    );
}
