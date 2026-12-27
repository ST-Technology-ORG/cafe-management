import { BarList, PopularItems } from '@/components/operations/charts';
import { StatCards } from '@/components/operations/ui';
import { Dashboard } from '@/lib/api/report-service';
import { formatRs } from '@/lib/utils/currency';
import { change, guestNote, liveTotal, orders, SalesOverTime, typeRows } from './shared';

export default function OverviewTab({ data }: { data: Dashboard }) {
    const { totals, previous, guests } = data;
    const days = data.byDay.length;
    const waiting = data.live.PENDING ?? 0;
    return (
        <>
            <StatCards stats={[
                { label: 'Sales', value: formatRs(totals.sales), icon: 'cash', ...change(totals.sales, previous.sales, days) },
                { label: 'Orders', value: totals.orders, icon: 'orders', ...change(totals.orders, previous.orders, days) },
                { label: 'Average order', value: formatRs(Math.round(totals.averageOrder)), icon: 'trend', ...change(totals.averageOrder, previous.averageOrder, days) },
                { label: 'Guests', value: guests.total, icon: 'users', note: guestNote(guests) },
                { label: 'Live orders', value: liveTotal(data), icon: 'clock', note: `${waiting} waiting to start`, tone: waiting ? 'warn' : undefined },
                { label: 'Not paid yet', value: formatRs(totals.unpaid), icon: 'wallet', note: 'Served in this period', tone: totals.unpaid ? 'warn' : undefined },
            ]} />
            <div className="grid gap-3.5 lg:grid-cols-3">
                <div className="grid min-w-0 lg:col-span-2"><SalesOverTime data={data} /></div>
                <BarList title="Sales by order type" rows={typeRows(data)} share empty="" />
                <PopularItems items={data.topItems} />
                <BarList title="Top staff" empty="No orders were completed by staff in this period." rows={data.topStaff.map((row) => ({ id: row.id, name: row.name, note: `${orders(row.orders)} completed`, value: row.sales }))} />
                <BarList title="Top customers" empty="Add a name or phone to an order to see your best customers here." rows={data.topCustomers.map((row) => ({ id: row.id, name: row.name || row.phone, note: [orders(row.orders), row.name && row.phone].filter(Boolean).join(', '), value: row.sales }))} />
            </div>
        </>
    );
}
