'use client';

import Link from 'next/link';
import { useState } from 'react';
import Button from '@/components/ui/Button';
import Modal from '@/components/ui/Modal';
import Spinner from '@/components/ui/Spinner';
import { errorMessage } from '@/lib/api/operations-service';
import { settingsService } from '@/lib/api/settings-service';
import { paymentService } from '@/lib/api/payment-service';
import { useCan } from '@/lib/hooks/use-can';
import { useLoad } from '@/lib/hooks/use-load';
import { useAuthStore } from '@/lib/store/auth-store';
import { toast } from '@/lib/store/toast-store';
import { Order, OrderStatus, PaymentMethod } from '@/lib/types';
import { billLines, billTitle, billTotals } from '@/lib/utils/bills';
import { cn } from '@/lib/utils/cn';
import { inPlan } from '@/lib/utils/features';
import { formatRs } from '@/lib/utils/currency';
import { formatDate } from '@/lib/utils/format';
import { orderNumber } from '@/lib/utils/order-number';
import { PAYMENT_LABELS, QR_METHODS, paymentOptions } from '@/lib/utils/payment-methods';
import { printPdf } from '@/lib/utils/print-pdf';
import Coupon, { useCoupon } from './Coupon';
import PayQr from './PayQr';
import StampCard, { useStampCard } from './StampCard';

const DISCOUNTS = [0, 5, 10, 15, 20];

/** Prints the paid bill by itself when the branch asked for that in Settings. */
const printPaidBill = async (orders: Order[]) => {
    try {
        const { billAutoPrint } = await settingsService.printing(orders[0].branchId);
        if (billAutoPrint) printPdf(await paymentService.billPdf(orders.map((order) => order.id)));
    } catch {
        toast.error('The payment is saved, but the bill could not be printed. Print it from Orders.');
    }
};

/** Takes the money for a whole bill. At a table that is everything ordered there and not paid yet. */
export default function CollectPayment({ order, onClose, onPaid }: {
    /** Any order of the bill. */
    order: Order;
    onClose: () => void;
    onPaid: (orders: Order[]) => void;
}) {
    const { data, failed, reload } = useLoad(() => paymentService.billOrders(order.id), [order.id]);
    return (
        <Modal isOpen onClose={onClose} title={`Bill, ${billTitle(order)}`} theme="light" size="md" fullContent>
            {data ? <BillForm orders={data.filter((entry) => !entry.paidAt && entry.status !== OrderStatus.CANCELLED)} onPaid={onPaid} /> : failed ? (
                <div className="p-8 text-center text-sm text-[#111727]">
                    <p className="mb-4">The bill could not be loaded.</p>
                    <Button size="sm" variant="outline" onClick={() => void reload()}>Try again</Button>
                </div>
            ) : <div className="flex justify-center p-12"><Spinner size="lg" /></div>}
        </Modal>
    );
}

function BillForm({ orders, onPaid }: { orders: Order[]; onPaid: (orders: Order[]) => void }) {
    const isOwner = useAuthStore((state) => state.isAdmin());
    const [skipped, setSkipped] = useState<string[]>([]);
    const canDiscount = useCan('discounts');
    const hasCoupons = useAuthStore((state) => inPlan(state.user, 'offers'));
    const [method, setMethod] = useState<PaymentMethod>(orders[0]?.paymentMethod ?? PaymentMethod.CASH_PAYMENT);
    // Empty until staff choose one, so a discount already given on an order is kept.
    const [percentText, setPercentText] = useState<string | null>(null);
    const [busy, setBusy] = useState<'pay' | 'print' | null>(null);
    const [error, setError] = useState('');
    // Someone tried to go on while a typed code was not applied.
    const [missedCoupon, setMissedCoupon] = useState(false);

    const chosen = orders.filter((order) => !skipped.includes(order.id));
    const percent = percentText === null ? undefined : Number(percentText || 0);
    const validPercent = percent === undefined || (percent >= 0 && percent <= 100);
    const ids = chosen.map((order) => order.id);
    const coupon = useCoupon(ids);
    const { offer } = coupon;
    // A coupon is the only discount on its bill.
    const usedPercent = offer || !validPercent ? undefined : percent;
    const plain = billTotals(chosen, offer ? 0 : usedPercent);
    const { subtotal, discount } = plain;
    const beforeReward = plain.total - (offer?.amount ?? 0);
    const stampCard = useStampCard(ids, usedPercent, orders.find((order) => order.customerPhone)?.customerPhone ?? '', offer?.code);
    const total = Math.round((beforeReward - stampCard.reward) * 100) / 100;
    const rates = [...new Set(chosen.map((order) => order.discountPercentage))];
    const shownPercent = percent ?? (rates.length === 1 ? rates[0] : undefined);
    const cooking = chosen.filter((order) => order.status !== OrderStatus.COMPLETED).length;
    const byQr = QR_METHODS.includes(method);
    const first = chosen[0];
    const remark = first ? (first.table ? `Table ${first.table.label}` : `Order ${orderNumber(first)}`) : '';

    const branch = useAuthStore((state) => state.user?.branches?.find((entry) => entry.id === orders[0]?.branchId));
    const { data: payment, failed: qrFailed } = useLoad(
        async () => (byQr && first && total > 0 && branch?.paymentQr ? paymentService.customQr(first.branchId, total, remark) : null),
        [byQr, first?.id, total, remark, branch?.paymentQr]
    );
    const qrReady = byQr && payment?.qr && payment.amount === total;

    if (orders.length === 0) return <p className="p-10 text-center text-sm text-[#5b6472]">This bill is already paid.</p>;

    const run = async (what: 'pay' | 'print') => {
        setMissedCoupon(coupon.unused);
        if (coupon.unused) return;
        setBusy(what);
        setError('');
        const options = { discountPercentage: usedPercent, offerCode: offer?.code, loyalty: stampCard.forBill };
        try {
            if (what === 'print') printPdf(await paymentService.billPdf(ids, options));
            else {
                const paid = await paymentService.payBill(ids, method, options);
                // The money is in: a printer problem must not look like a payment problem.
                void printPaidBill(paid);
                return onPaid(paid);
            }
        } catch (reason) {
            setError(errorMessage(reason, what === 'print' ? 'Could not print the bill' : 'Could not record the payment'));
        }
        setBusy(null);
    };

    return (
        <div className="flex max-h-[80dvh] flex-col text-[#111727]">
            <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-5">
                {orders.length > 1 && (
                    <details className="rounded-lg border border-[#e5e8ec] text-sm">
                        <summary className="cursor-pointer px-3 py-2.5 font-medium">{chosen.length} of {orders.length} orders on this bill</summary>
                        <ul className="border-t border-[#e5e8ec]">
                            {orders.map((order) => (
                                <li key={order.id}>
                                    <label className="flex min-h-11 cursor-pointer items-center gap-3 px-3">
                                        <input type="checkbox" checked={!skipped.includes(order.id)} onChange={() => setSkipped(skipped.includes(order.id) ? skipped.filter((id) => id !== order.id) : [...skipped, order.id])} className="h-4 w-4" />
                                        <span className="flex-1">#{orderNumber(order)}<span className="text-[#5b6472]">, {formatDate(order.createdAt, 'd MMM, h:mm a')}</span></span>
                                        <span className="tabular-nums">{formatRs(order.subtotalAmount)}</span>
                                    </label>
                                </li>
                            ))}
                        </ul>
                    </details>
                )}
                <ul className="space-y-1.5 text-sm">
                    {billLines(chosen).map((line) => (
                        <li key={line.key} className="flex justify-between gap-3"><span><b className="mr-1.5">{line.quantity}x</b>{line.name}</span><span className="flex-none tabular-nums">{formatRs(line.amount)}</span></li>
                    ))}
                </ul>
                {hasCoupons && <Coupon coupon={coupon} />}
                {offer ? <p className="text-sm text-[#5b6472]">The coupon takes the place of any other discount on this bill.</p> : canDiscount && <section>
                    <h3 className="mb-2 text-sm font-semibold">Discount on the whole bill</h3>
                    <div className="flex flex-wrap gap-1.5">
                        {DISCOUNTS.map((value) => (
                            <button key={value} type="button" aria-pressed={shownPercent === value} onClick={() => setPercentText(String(value))} className={cn('min-h-11 min-w-14 flex-1 rounded-lg border px-2 text-sm font-semibold', shownPercent === value ? 'border-brand-600 bg-brand-50 text-brand-700' : 'border-gray-300')}>{value === 0 ? 'None' : `${value}%`}</button>
                        ))}
                        <label className="flex items-center gap-1.5 text-sm text-[#5b6472]">
                            <input type="number" inputMode="decimal" min="0" max="100" step="0.01" aria-label="Other discount in percent" placeholder="Other" value={percentText ?? ''} onChange={(event) => setPercentText(event.target.value)} className="h-11 w-20 rounded-lg border border-gray-300 px-2 text-[#111727]" />%
                        </label>
                    </div>
                    {!validPercent && <p className="mt-1 text-sm text-[#b42336]">Enter a discount from 0 to 100.</p>}
                </section>}
                <StampCard card={stampCard} />
                <fieldset>
                    <legend className="mb-2 text-sm font-semibold">How is the customer paying?</legend>
                    <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                        {paymentOptions.map((option) => (
                            <button key={option.value} type="button" aria-pressed={method === option.value} onClick={() => setMethod(option.value as PaymentMethod)} className={cn('min-h-11 rounded-lg border px-2 text-sm font-medium', method === option.value ? 'border-brand-600 bg-brand-50 text-brand-700' : 'border-gray-300 hover:border-gray-400')}>
                                {option.label}
                            </button>
                        ))}
                    </div>
                </fieldset>
                {byQr && total > 0 && (!branch?.paymentQr ? (
                    <p className="rounded-lg bg-[#f5f7f9] px-3 py-2 text-sm text-[#5b6472]">
                        No payment QR is set up for this branch, so the customer has to scan your counter QR and type the amount.{' '}
                        {isOwner
                            ? <Link href={`/admin/branches/${orders[0].branchId}`} className="font-medium text-brand-600 underline">Add your payment QR</Link>
                            : 'Ask the owner to add it in Branches.'}
                    </p>
                ) : qrReady ? (
                    <>
                        <PayQr payment={payment} />
                        <p className="rounded-lg bg-[#fff0c2] px-3 py-2 text-sm text-[#6e4a00]">
                            Check that the money arrived in your merchant app or bank SMS before confirming. The app cannot see your bank.
                        </p>
                    </>
                ) : qrFailed ? (
                    <p className="text-sm text-[#b42336]">The QR could not be loaded. The customer can still scan your counter QR.</p>
                ) : <div className="flex justify-center py-6"><Spinner /></div>)}
            </div>
            <footer className="flex-none space-y-3 border-t border-[#e5e8ec] p-5">
                {(discount > 0 || offer || stampCard.reward > 0) && (
                    <div className="space-y-1 text-sm">
                        <p className="flex justify-between"><span>Subtotal</span><span className="tabular-nums">{formatRs(subtotal)}</span></p>
                        {discount > 0 && <p className="flex justify-between text-[#15703f]"><span>Discount{shownPercent ? ` (${shownPercent}%)` : ''}</span><span className="tabular-nums">-{formatRs(discount)}</span></p>}
                        {offer && <p className="flex justify-between text-[#15703f]"><span>Coupon {offer.code}</span><span className="tabular-nums">-{formatRs(offer.amount)}</span></p>}
                        {stampCard.reward > 0 && <p className="flex justify-between text-[#15703f]"><span>Stamp card reward</span><span className="tabular-nums">-{formatRs(stampCard.reward)}</span></p>}
                    </div>
                )}
                <p className="flex items-baseline justify-between"><span className="font-semibold">To pay</span><span className="text-2xl font-bold tabular-nums">{formatRs(total)}</span></p>
                {cooking > 0 && <p className="text-sm text-[#8a5300]">{cooking === 1 ? '1 order is' : `${cooking} orders are`} still in the kitchen.</p>}
                {missedCoupon && coupon.unused && <p role="alert" className="text-sm text-[#b42336]">The coupon code is not on this bill. Apply it, or clear the field.</p>}
                {error && <p role="alert" className="text-sm text-[#b42336]">{error}</p>}
                <div className="flex gap-2">
                    <Button variant="outline" size="sm" isLoading={busy === 'print'} disabled={busy !== null || (!offer && !validPercent) || chosen.length === 0 || stampCard.waiting || coupon.waiting} onClick={() => void run('print')}>Print bill</Button>
                    <Button size="sm" className="flex-1" isLoading={busy === 'pay'} disabled={busy !== null || (!offer && !validPercent) || chosen.length === 0 || stampCard.waiting || coupon.waiting} onClick={() => void run('pay')}>{PAYMENT_LABELS[method]} payment received</Button>
                </div>
            </footer>
        </div>
    );
}
