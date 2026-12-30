'use client';

import { useState } from 'react';
import Button from '@/components/ui/Button';
import { errorMessage } from '@/lib/api/operations-service';
import { AppliedOffer, paymentService } from '@/lib/api/payment-service';
import { useLoad } from '@/lib/hooks/use-load';
import { formatRs } from '@/lib/utils/currency';

/** The coupon on the bill that is being paid. The server works it out again whenever the chosen orders change. */
export function useCoupon(orderIds: string[]) {
    const [text, setText] = useState('');
    const [code, setCode] = useState('');
    // A new number asks again for the same code.
    const [attempt, setAttempt] = useState(0);
    const key = code && orderIds.length ? [attempt, code, ...orderIds].join() : '';
    const { data } = useLoad(async (): Promise<{ key: string; offer?: AppliedOffer; error?: string } | null> => {
        if (!key) return null;
        try {
            return { key, offer: await paymentService.checkOffer(orderIds, code) };
        } catch (reason) {
            return { key, error: errorMessage(reason, 'The coupon could not be checked') };
        }
    }, [key]);
    // An answer for another code or choice of orders is never used.
    const found = key && data?.key === key ? data : null;

    return {
        text,
        setText,
        offer: found?.offer ?? null,
        error: found?.error ?? '',
        /** A code was typed but is not on the bill, which is easy to miss before taking the money. */
        unused: Boolean(text.trim()) && !found?.offer,
        /** The price is not certain until the coupon is worked out. */
        waiting: Boolean(key) && !found,
        apply: () => {
            setCode(text.trim());
            setAttempt((count) => count + 1);
        },
        remove: () => {
            setCode('');
            setText('');
        },
    };
}

export default function Coupon({ coupon }: { coupon: ReturnType<typeof useCoupon> }) {
    const { offer } = coupon;
    return (
        <section>
            <h3 className="mb-2 text-sm font-semibold">Coupon</h3>
            {offer ? (
                <div className="flex min-h-11 items-center gap-3 rounded-lg border border-[#15703f] bg-[#d6f2e1] px-3 text-sm font-semibold text-[#14603a]">
                    <span className="min-w-0 flex-1 truncate">{offer.code}<span className="font-normal">, {offer.name}</span></span>
                    <span className="tabular-nums">-{formatRs(offer.amount)}</span>
                    <button type="button" onClick={coupon.remove} className="min-h-9 underline">Remove</button>
                </div>
            ) : (
                <form onSubmit={(event) => { event.preventDefault(); if (coupon.text.trim()) coupon.apply(); }} className="flex gap-2">
                    <input value={coupon.text} onChange={(event) => coupon.setText(event.target.value.toUpperCase())} placeholder="Code, such as DASHAIN10" aria-label="Coupon code" autoComplete="off" maxLength={60} className="h-11 min-w-0 flex-1 rounded-lg border border-gray-300 px-3 text-sm" />
                    <Button type="submit" size="sm" variant="outline" isLoading={coupon.waiting} disabled={!coupon.text.trim()}>Apply</Button>
                </form>
            )}
            {coupon.error && <p role="alert" className="mt-1 text-sm text-[#b42336]">{coupon.error}</p>}
        </section>
    );
}
