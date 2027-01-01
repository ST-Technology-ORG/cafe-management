import { format } from 'date-fns';
import { BarList, SalesAndSpending } from '@/components/operations/charts';
import { DataTable, Panel, StatCards } from '@/components/operations/ui';
import PlanLink from '@/components/shell/PlanLink';
import { Dashboard } from '@/lib/api/report-service';
import { cn } from '@/lib/utils/cn';
import { formatRs } from '@/lib/utils/currency';
import { paymentLabel } from '@/lib/utils/payment-methods';
import { change, orders } from './shared';

const words = (text: string) => text.charAt(0).toUpperCase() + text.slice(1).toLowerCase().replace(/_/g, ' ');

export default function FinanceTab({ data }: { data: Dashboard }) {
    const { finance, totals, previous } = data;
    return (
        <>
            <StatCards stats={[
                { label: 'Sales', value: formatRs(totals.sales), icon: 'cash', ...change(totals.sales, previous.sales, data.byDay.length) },
                { label: 'Purchases', value: formatRs(finance.purchases), icon: 'truck', note: 'Stock received' },
                { label: 'Expenses', value: formatRs(finance.expenses), icon: 'wallet', note: 'Rent, wages, bills' },
                { label: 'Sales minus spending', value: formatRs(finance.left), icon: 'trend', note: finance.left < 0 ? 'Spent more than sold' : 'Before tax', tone: finance.left < 0 ? 'down' : undefined },
                { label: 'Money received', value: formatRs(finance.received), icon: 'check', note: 'Payments taken' },
                { label: 'Not paid yet', value: formatRs(totals.unpaid), icon: 'clock', note: 'Served in this period', tone: totals.unpaid ? 'warn' : undefined },
            ]} />
            <div className="grid gap-3.5 lg:grid-cols-3">
                <div className="grid min-w-0 lg:col-span-2"><SalesAndSpending points={data.byDay} /></div>
                <BarList title="Received by payment method" share empty="No payments in this period." rows={finance.byMethod.map((row) => ({ id: row.method, name: paymentLabel(row.method), note: orders(row.orders), value: row.amount }))} />
                <div className="min-w-0 lg:col-span-2">
                    <Panel title="Latest transactions" action={<PlanLink feature="accounting.reports" href="/admin/accounting/reports" className="whitespace-nowrap text-sm font-medium text-brand-600">Financial reports</PlanLink>}>
                        <DataTable
                            empty="No money moved in this period."
                            rows={finance.transactions}
                            columns={[
                                { label: 'What', render: (row) => <>{row.detail}<div className="text-xs font-normal text-[#5b6472]">{row.type}{row.party && `, ${row.party}`}</div></> },
                                // Expenses are entered by day, so they have no time to show.
                                { label: 'When', render: (row) => <span className="whitespace-nowrap">{format(new Date(row.at), row.type === 'Expense' ? 'd MMM' : 'd MMM, h:mm a')}</span> },
                                { label: 'Method', render: (row) => (row.method ? paymentLabel(row.method) : 'On credit') },
                                { label: 'Amount', numeric: true, render: (row) => <b className={cn(row.amount < 0 ? 'text-[#b42336]' : 'text-[#15703f]')}>{row.amount > 0 && '+'}{formatRs(row.amount)}</b> },
                            ]}
                        />
                    </Panel>
                </div>
                <BarList title="Expenses by category" share empty="No expenses in this period." rows={finance.byCategory.map((row) => ({ id: row.category, name: words(row.category), value: row.amount }))} />
            </div>
        </>
    );
}
