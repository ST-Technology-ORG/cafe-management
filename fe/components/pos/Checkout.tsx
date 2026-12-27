import { ReactNode, useEffect } from 'react';
import Icon, { IconName } from '@/components/shell/Icon';
import { OrderType, PaymentMethod, RestaurantTable } from '@/lib/types';
import { cn } from '@/lib/utils/cn';
import { formatRs } from '@/lib/utils/currency';
import { ORDER_TYPE_LABELS } from '@/lib/utils/order-helpers';
import { paymentOptions } from '@/lib/utils/payment-methods';

export interface CheckoutDetails {
    name: string;
    phone: string;
    orderType: OrderType;
    guests: string;
    address: string;
    paymentMethod: PaymentMethod;
}

interface CheckoutProps {
    lines: { key: string; name: string; note?: string; quantity: number; amount: number }[];
    total: number;
    details: CheckoutDetails;
    onDetails: (details: CheckoutDetails) => void;
    tables: RestaurantTable[];
    /** Id of the chosen table, `noTable` for the counter, or '' when nothing is chosen yet. */
    table: string;
    noTable: string;
    onTable: (id: string) => void;
    /** What each table already owes. A new order joins that bill. */
    owed: Map<string, number>;
    isSaving: boolean;
    onConfirm: () => void;
    onClose: () => void;
}

const TYPE_ICONS: Record<OrderType, IconName> = {
    [OrderType.DINE_IN]: 'table',
    [OrderType.DELIVERY]: 'truck',
    [OrderType.TAKEAWAY]: 'bag',
};
const field = 'h-11 w-full rounded-lg border border-gray-300 bg-white px-3 text-sm focus:outline-none focus:ring-2 focus:ring-brand-500';

function Choice({ active, className, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement> & { active: boolean }) {
    return (
        <button
            type="button"
            aria-pressed={active}
            {...props}
            className={cn(
                'min-h-11 rounded-lg border px-3 text-sm font-semibold transition-colors',
                active ? 'border-brand-600 bg-brand-50 text-brand-700' : 'border-gray-200 bg-white text-gray-700 hover:border-brand-400',
                className
            )}
        />
    );
}

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
    return (
        <section>
            <h3 className="mb-2 text-sm font-semibold text-gray-900">{title}{hint && <span className="ml-1.5 font-normal text-gray-500">{hint}</span>}</h3>
            {children}
        </section>
    );
}

export default function Checkout(props: CheckoutProps) {
    const { details, onDetails, onClose, tables, table, total, isSaving } = props;
    const set = (change: Partial<CheckoutDetails>) => onDetails({ ...details, ...change });
    const isDineIn = details.orderType === OrderType.DINE_IN;
    const isDelivery = details.orderType === OrderType.DELIVERY;
    const owes = isDineIn ? props.owed.get(table) : undefined;
    const guests = Number(details.guests) || 0;

    // Says what is still needed, so the button never fails without a reason.
    const missing = isDineIn && tables.length > 0 && !table
        ? 'Choose a table'
        : isDelivery && !details.phone.trim()
          ? 'Enter the phone number'
          : isDelivery && !details.address.trim()
            ? 'Enter the address'
            : '';

    useEffect(() => {
        const onKey = (event: KeyboardEvent) => {
            if (event.key === 'Escape') onClose();
        };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [onClose]);

    return (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 sm:items-center sm:p-4" onMouseDown={(event) => event.target === event.currentTarget && onClose()}>
            <div role="dialog" aria-modal="true" aria-label="Checkout" className="flex max-h-[94dvh] w-full max-w-4xl flex-col overflow-hidden rounded-t-2xl bg-white sm:max-h-[90vh] sm:rounded-2xl">
                <header className="flex flex-none items-center justify-between border-b border-gray-200 px-5 py-3">
                    <h2 className="text-xl font-bold text-gray-900">Checkout</h2>
                    <button type="button" onClick={onClose} aria-label="Close" className="grid h-10 w-10 place-items-center rounded-lg text-gray-700 hover:bg-gray-100"><Icon name="close" className="h-5 w-5" /></button>
                </header>

                <div className="grid min-h-0 flex-1 overflow-y-auto md:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
                    <div className="space-y-5 p-5">
                        <div role="group" aria-label="Order type" className="grid grid-cols-3 gap-2">
                            {(Object.keys(ORDER_TYPE_LABELS) as OrderType[]).map((type) => (
                                <Choice key={type} active={details.orderType === type} onClick={() => set({ orderType: type })} className="flex min-h-16 flex-col items-center justify-center gap-1">
                                    <Icon name={TYPE_ICONS[type]} className="h-5 w-5" />
                                    {ORDER_TYPE_LABELS[type]}
                                </Choice>
                            ))}
                        </div>

                        {isDineIn && tables.length > 0 && (
                            <Section title="Table" hint={owes ? 'this order joins the bill already open' : undefined}>
                                <div className="grid max-h-40 grid-cols-4 gap-2 overflow-y-auto sm:grid-cols-5">
                                    {tables.map((entry) => <Choice key={entry.id} active={table === entry.id} onClick={() => props.onTable(entry.id)} className="truncate px-1" title={`Table ${entry.label}`}>{entry.label}{props.owed.has(entry.id) && <span className="block text-[11px] font-medium leading-tight text-[#8a5300]">Taken</span>}</Choice>)}
                                    <Choice active={table === props.noTable} onClick={() => props.onTable(props.noTable)} className="px-1">Counter</Choice>
                                </div>
                            </Section>
                        )}

                        {isDineIn && (
                            <Section title="Guests" hint="optional, skip if the table orders again">
                                <div className="flex w-fit items-center rounded-lg border border-gray-300">
                                    <button type="button" aria-label="One guest less" disabled={guests === 0} onClick={() => set({ guests: guests > 1 ? String(guests - 1) : '' })} className="h-11 w-12 text-xl text-gray-700 disabled:opacity-30">−</button>
                                    <input inputMode="numeric" aria-label="Number of guests" placeholder="0" value={details.guests} onChange={(event) => set({ guests: event.target.value.replace(/\D/g, '').slice(0, 3) })} className="h-11 w-14 border-x border-gray-300 text-center font-semibold focus:outline-none focus:ring-2 focus:ring-brand-500" />
                                    <button type="button" aria-label="One guest more" onClick={() => set({ guests: String(Math.min(guests + 1, 500)) })} className="h-11 w-12 text-xl text-gray-700">+</button>
                                </div>
                            </Section>
                        )}

                        <Section title="Customer" hint={isDelivery ? undefined : 'optional'}>
                            <div className="grid gap-2 sm:grid-cols-2">
                                <input value={details.name} onChange={(event) => set({ name: event.target.value })} placeholder="Name" aria-label="Customer name" className={field} />
                                <input type="tel" value={details.phone} onChange={(event) => set({ phone: event.target.value })} placeholder={isDelivery ? 'Phone (needed)' : 'Phone'} aria-label="Customer phone" className={field} />
                                {isDelivery && <textarea rows={2} maxLength={300} value={details.address} onChange={(event) => set({ address: event.target.value })} placeholder="Delivery address (needed): street, area, landmark" aria-label="Delivery address" className={cn(field, 'h-auto py-2.5 sm:col-span-2')} />}
                            </div>
                        </Section>
                    </div>

                    <div className="space-y-5 border-t border-gray-200 bg-[#f8f9fb] p-5 md:border-l md:border-t-0">
                        <Section title="Order">
                            <ul className="max-h-44 space-y-2 overflow-y-auto text-sm">
                                {props.lines.map((line) => (
                                    <li key={line.key} className="flex justify-between gap-3">
                                        <span className="min-w-0 text-gray-700"><b className="mr-1.5 text-gray-900">{line.quantity}x</b>{line.name}{line.note && <span className="block text-xs font-medium text-amber-700">{line.note}</span>}</span>
                                        <span className="flex-none font-medium tabular-nums">{formatRs(line.amount)}</span>
                                    </li>
                                ))}
                            </ul>
                        </Section>

                        <Section title="Payment" hint="collected later, with any discount">
                            <select value={details.paymentMethod} onChange={(event) => set({ paymentMethod: event.target.value as PaymentMethod })} aria-label="How they will pay" className={field}>
                                {paymentOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                            </select>
                        </Section>
                    </div>
                </div>

                <footer className="flex flex-none items-center justify-between gap-4 border-t border-gray-200 px-5 py-3">
                    <div>
                        <p className="text-xl font-bold leading-tight text-gray-900">{formatRs(total)}</p>
                        <p className="text-xs text-gray-600">{owes ? `Table bill becomes ${formatRs(owes + total)}` : 'This order'}</p>
                    </div>
                    <button type="button" onClick={props.onConfirm} disabled={isSaving || Boolean(missing)} className={cn('min-h-12 flex-1 rounded-xl px-4 font-semibold disabled:cursor-not-allowed sm:max-w-xs', missing ? 'bg-[#e5e8ec] text-[#3d4653]' : 'bg-brand-600 text-white hover:bg-brand-700 disabled:opacity-60')}>
                        {isSaving ? 'Placing order...' : missing || 'Place order'}
                    </button>
                </footer>
            </div>
        </div>
    );
}
