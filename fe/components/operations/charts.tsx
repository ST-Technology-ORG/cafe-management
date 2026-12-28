'use client';

import { useState } from 'react';
import { TopItemReport, TrendPoint } from '@/lib/types';
import { formatRs } from '@/lib/utils/currency';
import { cn } from '@/lib/utils/cn';

const dayLabel = (date: string) => new Date(`${date}T00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

/** Gap between the 4 axis steps: 1, 2, 2.5 or 5 times a power of ten. Counts only use whole steps. */
const axisStep = (value: number, minimum: number, whole: boolean) => {
    const target = Math.max(value / 4, minimum);
    const power = 10 ** Math.floor(Math.log10(target));
    const steps = [1, 2, 2.5, 5, 10].filter((step) => !whole || Number.isInteger(step * power));
    return (steps.find((step) => step * power >= target) ?? 10) * power;
};

const compact = (value: number) => value.toLocaleString('en-IN', { notation: 'compact' });
const countOrders = (count: number) => `${count.toLocaleString('en-IN')} ${count === 1 ? 'order' : 'orders'}`;

const METRICS = {
    sales: { label: 'Sales', bar: 'bg-brand-500', minimumStep: 25, format: formatRs, short: (value: number) => `Rs. ${compact(value)}` },
    orders: { label: 'Orders', bar: 'bg-amber-500', minimumStep: 1, format: countOrders, short: compact },
};

interface Bar {
    key: string;
    /** Under the axis. */
    label: string;
    /** Everything about this bar in words, shown on hover and read aloud. */
    title: string;
    /** One number for each series. */
    values: number[];
}

/** Columns on a shared axis. `series` holds the colour of each number in `values`. */
function Bars({ bars, series, minimumStep, short, exact, onActive }: {
    bars: Bar[];
    series: string[];
    minimumStep: number;
    short: (value: number) => string;
    exact: (value: number) => string;
    onActive: (bar: Bar | null) => void;
}) {
    const step = axisStep(Math.max(0, ...bars.flatMap((bar) => bar.values)), minimumStep, minimumStep === 1);
    const every = Math.ceil(bars.length / 8);
    return (
        <div className="flex min-h-[300px] flex-1 gap-2 p-4 pt-7">
            <div className="flex flex-col justify-between pb-6 text-right text-xs tabular-nums text-[#5b6472]" aria-hidden="true">
                {[4, 3, 2, 1, 0].map((line) => <span key={line} className="-my-2 whitespace-nowrap">{short(step * line)}</span>)}
            </div>
            <div className="relative min-w-0 flex-1" onPointerLeave={() => onActive(null)}>
                <div className="absolute inset-x-0 bottom-6 top-0 flex flex-col justify-between" aria-hidden="true">
                    {[0, 1, 2, 3, 4].map((line) => <span key={line} className="h-px bg-[#e5e8ec]" />)}
                </div>
                <div className="absolute inset-0 flex">
                    {bars.map((bar, index) => (
                        <button
                            key={bar.key}
                            type="button"
                            onPointerEnter={() => onActive(bar)}
                            onFocus={() => onActive(bar)}
                            onBlur={() => onActive(null)}
                            aria-label={bar.title}
                            className="group relative flex h-full min-w-0 flex-1 flex-col items-center rounded hover:bg-[#111727]/[0.03]"
                        >
                            <span className="flex w-full flex-1 items-end justify-center gap-0.5 px-px">
                                {bar.values.map((value, which) => (
                                    <span key={which} className={cn('relative w-[62%] rounded-t', series.length > 1 ? 'max-w-6' : 'max-w-12', series[which])} style={{ height: `${(Math.max(value, 0) / (step * 4)) * 100}%` }}>
                                        {series.length === 1 && bars.length <= 10 && value > 0 && (
                                            <span className="absolute bottom-full left-1/2 -translate-x-1/2 whitespace-nowrap text-[11px] font-semibold leading-4 text-[#111727]">{exact(value)}</span>
                                        )}
                                    </span>
                                ))}
                            </span>
                            <span className="flex h-6 items-end whitespace-nowrap text-xs text-[#5b6472]">{(bars.length - 1 - index) % every === 0 ? bar.label : ''}</span>
                        </button>
                    ))}
                </div>
            </div>
        </div>
    );
}

export function SalesChart({ points, label = dayLabel, start = 'sales' }: { points: TrendPoint[]; label?: (key: string) => string; start?: 'sales' | 'orders' }) {
    const [metric, setMetric] = useState<'sales' | 'orders'>(start);
    const [active, setActive] = useState<Bar | null>(null);
    const { bar, minimumStep, format, short } = METRICS[metric];
    const total = points.reduce((sum, point) => sum + point[metric], 0);

    return (
        <section className="panel flex min-w-0 flex-col">
            <header className="flex flex-wrap items-center justify-between gap-2 border-b border-[#e5e8ec] px-4 py-3">
                <div>
                    <h2 className="text-[15px] font-semibold">{METRICS[metric].label} overview</h2>
                    <p className="text-[13px] text-[#5b6472]" aria-live="polite">
                        {active?.title ?? (metric === 'sales' ? `${format(total)} from completed orders` : `${format(total)} completed`)}
                    </p>
                </div>
                <div className="flex overflow-hidden rounded-lg border border-[#d5dae1] text-sm font-medium">
                    {(['sales', 'orders'] as const).map((key) => (
                        <button key={key} type="button" aria-pressed={metric === key} onClick={() => setMetric(key)} className={cn('min-h-9 px-3', metric === key && 'bg-[#5b6472] text-white')}>
                            {METRICS[key].label}
                        </button>
                    ))}
                </div>
            </header>
            <Bars
                bars={points.map((point) => ({ key: point.date, label: label(point.date), title: `${label(point.date)}: ${formatRs(point.sales)}, ${countOrders(point.orders)}`, values: [point[metric]] }))}
                series={[bar]}
                minimumStep={minimumStep}
                short={short}
                exact={(value) => (metric === 'sales' ? formatRs(Math.round(value)) : String(value))}
                onActive={setActive}
            />
        </section>
    );
}

/** One number for each month, such as income or new cafes. `month` is 'YYYY-MM'. */
export function MonthChart({ title, points, money }: { title: string; points: { month: string; value: number }[]; money?: boolean }) {
    const [active, setActive] = useState<Bar | null>(null);
    const name = (month: string, year: 'numeric' | undefined) => new Date(`${month}-01T00:00`).toLocaleDateString('en-GB', { month: 'short', year });
    const format = (value: number) => (money ? formatRs(value) : value.toLocaleString('en-IN'));
    return (
        <section className="panel flex min-w-0 flex-col">
            <header className="border-b border-[#e5e8ec] px-4 py-3">
                <h2 className="text-[15px] font-semibold">{title}</h2>
                <p className="text-[13px] text-[#5b6472]" aria-live="polite">{active?.title ?? `${format(points.reduce((sum, point) => sum + point.value, 0))} in ${points.length} months`}</p>
            </header>
            <Bars
                bars={points.map((point) => ({ key: point.month, label: name(point.month, undefined), title: `${name(point.month, 'numeric')}: ${format(point.value)}`, values: [point.value] }))}
                series={['bg-brand-500']}
                minimumStep={money ? 25 : 1}
                short={money ? METRICS.sales.short : compact}
                exact={format}
                onActive={setActive}
            />
        </section>
    );
}

export { countOrders };

export const hourLabel = (hour: number | string) => {
    const value = Number(hour);
    return `${value % 12 || 12} ${value < 12 ? 'am' : 'pm'}`;
};

/** Hours from the first to the last one with something in it, and at least 8 am to 8 pm. */
export const openHours = <T extends { hour: number }>(hours: T[], used: (row: T) => boolean) => {
    const busy = hours.filter(used).map((row) => row.hour);
    return hours.filter((row) => row.hour >= Math.min(8, ...busy) && row.hour <= Math.max(20, ...busy));
};

export function GuestsByHour({ hours, summary }: { hours: { hour: number; guests: number }[]; summary: string }) {
    const [active, setActive] = useState<Bar | null>(null);
    const people = (count: number) => `${count} ${count === 1 ? 'guest' : 'guests'}`;
    return (
        <section className="panel flex min-w-0 flex-col">
            <header className="border-b border-[#e5e8ec] px-4 py-3">
                <h2 className="text-[15px] font-semibold">Guests by hour</h2>
                <p className="text-[13px] text-[#5b6472]" aria-live="polite">{active?.title ?? summary}</p>
            </header>
            <Bars
                bars={openHours(hours, (row) => row.guests > 0).map((row) => ({ key: String(row.hour), label: hourLabel(row.hour), title: `${hourLabel(row.hour)}: ${people(row.guests)}`, values: [row.guests] }))}
                series={['bg-brand-500']}
                minimumStep={1}
                short={compact}
                exact={String}
                onActive={setActive}
            />
        </section>
    );
}

export function SalesAndSpending({ points }: { points: { date: string; sales: number; spent: number }[] }) {
    const [active, setActive] = useState<Bar | null>(null);
    return (
        <section className="panel flex min-w-0 flex-col">
            <header className="flex flex-wrap items-center justify-between gap-2 border-b border-[#e5e8ec] px-4 py-3">
                <div>
                    <h2 className="text-[15px] font-semibold">Sales and spending</h2>
                    <p className="text-[13px] text-[#5b6472]" aria-live="polite">{active?.title ?? 'Spending is purchases received plus expenses'}</p>
                </div>
                <p className="flex gap-4 text-[13px] text-[#5b6472]">
                    <span><i className="mr-1.5 inline-block h-2.5 w-2.5 rounded-sm bg-brand-500" />Sales</span>
                    <span><i className="mr-1.5 inline-block h-2.5 w-2.5 rounded-sm bg-[#d97706]" />Spending</span>
                </p>
            </header>
            <Bars
                bars={points.map((point) => ({ key: point.date, label: dayLabel(point.date), title: `${dayLabel(point.date)}: sales ${formatRs(point.sales)}, spending ${formatRs(point.spent)}`, values: [point.sales, point.spent] }))}
                series={['bg-brand-500', 'bg-[#d97706]']}
                minimumStep={25}
                short={METRICS.sales.short}
                exact={formatRs}
                onActive={setActive}
            />
        </section>
    );
}

/** A short list where a thin bar under each row shows its share of the biggest one, or of the whole. */
export function BarList({ title, rows, empty, share }: {
    title: string;
    rows: { id: string; name: string; note?: string; value: number; shown?: string; color?: string }[];
    empty: string;
    /** Also show each row's percentage of the total. */
    share?: boolean;
}) {
    const total = rows.reduce((sum, row) => sum + row.value, 0);
    const biggest = share ? total : Math.max(0, ...rows.map((row) => row.value));
    return (
        <section className="panel min-w-0">
            <header className="border-b border-[#e5e8ec] px-4 py-3"><h2 className="text-[15px] font-semibold">{title}</h2></header>
            {rows.length === 0 ? <p className="px-4 py-12 text-center text-sm text-[#5b6472]">{empty}</p> : (
                <ul className="space-y-4 p-4">
                    {rows.map((row) => (
                        <li key={row.id}>
                            <div className="flex items-baseline justify-between gap-3 text-sm">
                                <span className="min-w-0 truncate font-semibold" title={row.name}>{row.name}</span>
                                <span className="flex-none font-semibold tabular-nums">{row.shown ?? formatRs(row.value)}</span>
                            </div>
                            <div className="mt-0.5 flex justify-between gap-3 text-[13px] text-[#5b6472]">
                                <span className="min-w-0 truncate">{row.note}</span>
                                {share && total > 0 && <span className="flex-none tabular-nums">{((row.value / total) * 100).toFixed(1)}%</span>}
                            </div>
                            <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-[#eef0f3]" aria-hidden="true">
                                <div className="h-full rounded-full" style={{ width: `${biggest > 0 ? (row.value / biggest) * 100 : 0}%`, background: row.color ?? '#1e8ed6' }} />
                            </div>
                        </li>
                    ))}
                </ul>
            )}
        </section>
    );
}

const COLORS = ['#1e8ed6', '#f59e0b', '#16a34a', '#a855f7'];
const OTHER = '#94a3b8';

export function ItemShare({ items, total }: { items: TopItemReport[]; total: number }) {
    const top = items.slice(0, 4);
    const rest = total - top.reduce((sum, item) => sum + item.revenue, 0);
    const slices = [
        ...top.map((item, index) => ({ name: item.name, value: item.revenue, color: COLORS[index] })),
        ...(rest > 0.5 ? [{ name: 'Others', value: rest, color: OTHER }] : []),
    ];
    const starts = slices.map((_, index) => slices.slice(0, index).reduce((sum, slice) => sum + (slice.value / total) * 100, 0));
    const gap = slices.length > 1 ? 0.7 : 0;

    return (
        <section className="panel">
            <header className="border-b border-[#e5e8ec] px-4 py-3"><h2 className="text-[15px] font-semibold">Sales by item</h2></header>
            {total <= 0 ? <p className="px-4 py-16 text-center text-sm text-[#5b6472]">No items sold in this period.</p> : (
                <div className="p-4">
                    <svg viewBox="0 0 120 120" className="mx-auto w-44" role="img" aria-label="Share of sales by item">
                        {slices.map((slice, index) => {
                            const share = (slice.value / total) * 100;
                            const drawn = Math.max(share - gap, 0.3);
                            return (
                                <circle key={index} cx="60" cy="60" r="46" fill="none" stroke={slice.color} strokeWidth="20" pathLength="100" strokeDasharray={`${drawn} ${100 - drawn}`} strokeDashoffset={-starts[index]} transform="rotate(-90 60 60)">
                                    <title>{`${slice.name}: ${formatRs(slice.value)}`}</title>
                                </circle>
                            );
                        })}
                    </svg>
                    <ul className="mt-4 space-y-2 text-sm">
                        {slices.map((slice, index) => (
                            <li key={index} className="flex items-center gap-2">
                                <span className="h-2.5 w-2.5 flex-none rounded-sm" style={{ background: slice.color }} />
                                <span className="min-w-0 flex-1 truncate">{slice.name}</span>
                                <b>{((slice.value / total) * 100).toFixed(1)}%</b>
                            </li>
                        ))}
                    </ul>
                </div>
            )}
        </section>
    );
}

export function PopularItems({ items }: { items: TopItemReport[] }) {
    return (
        <section className="panel min-w-0">
            <header className="border-b border-[#e5e8ec] px-4 py-3"><h2 className="text-[15px] font-semibold">Popular menu items</h2></header>
            {items.length === 0 ? <p className="px-4 py-12 text-center text-sm text-[#5b6472]">No items sold in this period.</p> : (
                <table className="w-full text-left text-sm">
                    <thead>
                        <tr className="border-b border-[#e5e8ec] text-[13px] text-[#5b6472]">
                            <th className="px-4 py-3 font-medium">Item</th>
                            <th className="px-4 py-3 text-right font-medium">Sold</th>
                            <th className="px-4 py-3 text-right font-medium">Revenue</th>
                        </tr>
                    </thead>
                    <tbody>
                        {items.map((item) => (
                            <tr key={item.menuItemId} className="border-b border-[#e5e8ec] last:border-0">
                                <td className="px-4 py-3 font-semibold">{item.name}</td>
                                <td className="px-4 py-3 text-right tabular-nums">{item.quantity}</td>
                                <td className="whitespace-nowrap px-4 py-3 text-right tabular-nums">{formatRs(item.revenue)}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            )}
        </section>
    );
}
