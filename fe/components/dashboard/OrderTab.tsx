import { BarList, GuestsByHour, ItemShare, PopularItems } from '@/components/operations/charts';
import { StatCards } from '@/components/operations/ui';
import { Dashboard } from '@/lib/api/report-service';
import { formatRs } from '@/lib/utils/currency';
import { BusyHours, change, guestNote, LiveOrders, orders, people, typeRows } from './shared';

export default function OrderTab({ data }: { data: Dashboard }) {
    const { totals, previous, guests } = data;
    return (
        <>
            <StatCards stats={[
                { label: 'Orders', value: totals.orders, icon: 'orders', ...change(totals.orders, previous.orders, data.byDay.length) },
                { label: 'Completed', value: totals.completed, icon: 'check', note: totals.discounts ? `${formatRs(totals.discounts)} in discounts` : 'No discounts given' },
                { label: 'Cancelled', value: totals.cancelled, icon: 'close', note: totals.cancelled ? `${formatRs(totals.cancelledValue)} lost` : 'None', tone: totals.cancelled ? 'down' : undefined },
                { label: 'Guests', value: guests.total, icon: 'users', note: guestNote(guests) },
                { label: 'Dining now', value: guests.now.guests || guests.now.orders, icon: 'table', note: guests.now.guests ? `guests, ${orders(guests.now.orders)} open` : guests.now.orders === 1 ? 'open dine-in order' : 'open dine-in orders' },
                { label: 'Bookings', value: guests.bookings, icon: 'calendar', note: guests.bookings ? `For ${people(guests.bookedGuests)}` : 'None in this period' },
            ]} />
            <div className="grid gap-3.5 lg:grid-cols-3">
                <div className="grid min-w-0 lg:col-span-2"><BusyHours data={data} start="orders" /></div>
                <LiveOrders data={data} />
                <div className="grid min-w-0 lg:col-span-2"><GuestsByHour hours={data.byHour} summary={`${people(guests.total)}. ${guestNote(guests)}`} /></div>
                <BarList title="Orders by type" share empty="" rows={typeRows(data).map((row, index) => ({ ...row, note: formatRs(row.value), value: data.byType[index].orders, shown: orders(data.byType[index].orders) }))} />
                <ItemShare items={data.topItems} total={totals.itemRevenue} />
                <div className="grid min-w-0 lg:col-span-2"><PopularItems items={data.topItems} /></div>
            </div>
        </>
    );
}
