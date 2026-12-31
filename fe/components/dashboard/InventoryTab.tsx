import Link from 'next/link';
import { format } from 'date-fns';
import { BarList } from '@/components/operations/charts';
import { DataTable, Panel, StatCards } from '@/components/operations/ui';
import PlanLink from '@/components/shell/PlanLink';
import { Dashboard } from '@/lib/api/report-service';
import { formatRs } from '@/lib/utils/currency';

const link = 'whitespace-nowrap text-sm font-medium text-brand-600';
const amount = (quantity: number, unit: string) => `${quantity.toLocaleString('en-IN', { maximumFractionDigits: 3 })} ${unit}`;

export default function InventoryTab({ data }: { data: Dashboard }) {
    const { inventory, finance } = data;
    return (
        <>
            <StatCards stats={[
                { label: 'Stock items', value: inventory.items, icon: 'box', note: 'In your inventory' },
                { label: 'Stock value', value: formatRs(inventory.value), icon: 'cash', note: 'At what it cost' },
                { label: 'Running low', value: inventory.lowCount, icon: 'bell', note: inventory.lowCount ? 'Time to reorder' : 'All stocked up', tone: inventory.lowCount ? 'warn' : 'up' },
                { label: 'Out of stock', value: inventory.out, icon: 'close', note: inventory.out ? 'Nothing left' : 'None', tone: inventory.out ? 'down' : undefined },
                { label: 'Purchases', value: formatRs(finance.purchases), icon: 'truck', note: 'Received in this period' },
            ]} />
            <div className="grid gap-3.5 lg:grid-cols-3">
                <div className="min-w-0 lg:col-span-2">
                    <Panel title="Reorder soon" action={<Link href="/admin/inventory" className={link}>All stock</Link>}>
                        <DataTable
                            empty={inventory.items ? 'Everything is above its reorder level.' : 'Add stock items to follow them here.'}
                            rows={inventory.low}
                            columns={[
                                { label: 'Item', render: (row) => row.name },
                                { label: 'Left', numeric: true, render: (row) => <b className={row.quantity <= 0 ? 'text-[#b42336]' : 'text-[#8a5300]'}>{amount(row.quantity, row.unit)}</b> },
                                { label: 'Reorder at', numeric: true, render: (row) => amount(row.reorderLevel, row.unit) },
                            ]}
                        />
                    </Panel>
                </div>
                <BarList title="Stock value by category" share empty="No stock items yet." rows={inventory.byCategory.map((row) => ({ id: row.category, name: row.category, note: `${row.items} ${row.items === 1 ? 'item' : 'items'}`, value: row.value }))} />
                <div className="min-w-0 lg:col-span-3">
                    <Panel title="Latest purchases" action={<PlanLink feature="inventory.purchases" href="/admin/purchases" className={link}>All purchases</PlanLink>}>
                        <DataTable
                            empty="No stock was received in this period."
                            rows={inventory.purchases}
                            columns={[
                                { label: 'Item', render: (row) => row.name },
                                { label: 'Received', render: (row) => format(new Date(row.at), 'd MMM') },
                                { label: 'Supplier', render: (row) => row.supplier || '-' },
                                { label: 'Quantity', numeric: true, render: (row) => amount(row.quantity, row.unit) },
                                { label: 'Cost', numeric: true, render: (row) => <b>{formatRs(row.amount)}</b> },
                            ]}
                        />
                    </Panel>
                </div>
            </div>
        </>
    );
}
