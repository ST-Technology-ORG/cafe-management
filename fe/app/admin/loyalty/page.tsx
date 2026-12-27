'use client';

import { FormEvent, useState } from 'react';
import { FormModal } from '@/components/accounting/ui';
import StampRow from '@/components/loyalty/StampRow';
import LoadState from '@/components/operations/LoadState';
import { DataTable, PageHeader, Panel, RowButton, StatCards, Tabs } from '@/components/operations/ui';
import { Choice, inputClass, SwitchRow, TextInput } from '@/components/settings/fields';
import Button from '@/components/ui/Button';
import Modal from '@/components/ui/Modal';
import { LoyaltyCard, LoyaltyProgram, loyaltyService, RewardType } from '@/lib/api/loyalty-service';
import { menuService } from '@/lib/api/menu-service';
import { errorMessage } from '@/lib/api/operations-service';
import { useLoad } from '@/lib/hooks/use-load';
import { useAuthStore } from '@/lib/store/auth-store';
import { toast } from '@/lib/store/toast-store';
import { formatRs } from '@/lib/utils/currency';
import { formatDate } from '@/lib/utils/format';

type Tab = 'cards' | 'setup';

export default function LoyaltyPage() {
    const [typed, setTyped] = useState('');
    const [search, setSearch] = useState('');
    const { data, failed, reload } = useLoad(() => loyaltyService.cards(search), [search]);
    const [tab, setTab] = useState<Tab | null>(null);
    const [dialog, setDialog] = useState<{ kind: 'new' } | { kind: 'stamps' | 'history'; card: LoyaltyCard } | null>(null);
    if (!data) return <LoadState failed={failed} onRetry={() => void reload()} />;
    const { program } = data;
    // Without a card to show yet, setting up is the first thing to do.
    const shown = tab ?? (program.isActive || data.count ? 'cards' : 'setup');
    const done = (message: string) => {
        setDialog(null);
        toast.success(message);
        void reload();
    };

    return (
        <div>
            <PageHeader title="Loyalty" description="A stamp for every paid bill, and a reward when the card is full.">
                {program.isActive && <Button size="sm" onClick={() => setDialog({ kind: 'new' })}>Add a card</Button>}
            </PageHeader>
            <Tabs label="Loyalty" value={shown} onChange={setTab} tabs={[{ id: 'cards', name: 'Customer cards', icon: 'users' }, { id: 'setup', name: 'Card and reward', icon: 'gift' }]} />
            {shown === 'setup' ? <Setup saved={program} onSaved={() => void reload()} /> : (
                <>
                    {!program.isActive && <p className="mb-4 rounded-lg bg-[#fff0c2] px-4 py-3 text-sm text-[#6e4a00]">Stamp cards are off, so no stamps are given. Turn them on in Card and reward.</p>}
                    <StatCards stats={[
                        { label: 'Cards', value: data.count, icon: 'users' },
                        { label: 'Ready for a reward', value: data.ready, icon: 'gift' },
                        { label: 'Rewards used', value: data.rewardsUsed, icon: 'check' },
                    ]} />
                    <section className="panel">
                        <form role="search" onSubmit={(event: FormEvent) => { event.preventDefault(); setSearch(typed.trim()); }} className="flex gap-2 border-b border-[#e5e8ec] p-3">
                            <input type="search" value={typed} onChange={(event) => { setTyped(event.target.value); if (!event.target.value) setSearch(''); }} placeholder="Name or phone number" aria-label="Search cards" className="h-10 w-full rounded-lg border px-3 text-sm sm:max-w-xs" />
                            <Button type="submit" size="sm" variant="outline">Search</Button>
                        </form>
                        <DataTable
                            rows={data.cards}
                            empty={search ? 'No card matches.' : 'No cards yet. Type the customer\'s phone number when you take a payment, and their card opens by itself.'}
                            columns={[
                                { label: 'Customer', render: (card) => <>{card.name || 'No name given'}<div className="text-[13px] font-normal text-[#5b6472]">{card.phone}</div></> },
                                { label: 'Stamps', render: (card) => <span className={card.stamps >= program.stampsNeeded ? 'rounded-full bg-[#d6f2e1] px-2.5 py-1 font-semibold text-[#14603a]' : ''}>{card.stamps >= program.stampsNeeded ? `${card.stamps}, reward ready` : `${card.stamps} of ${program.stampsNeeded}`}</span> },
                                { label: 'Rewards used', numeric: true, render: (card) => card.rewardsUsed },
                                { label: 'Last change', render: (card) => formatDate(card.updatedAt, 'd MMM yyyy') },
                            ]}
                            actions={(card) => (
                                <>
                                    <RowButton onClick={() => setDialog({ kind: 'history', card })}>History</RowButton>
                                    <RowButton onClick={() => setDialog({ kind: 'stamps', card })}>Change stamps</RowButton>
                                </>
                            )}
                        />
                    </section>
                    {data.count > data.cards.length && !search && <p className="mt-2 text-[13px] text-[#5b6472]">Showing the latest {data.cards.length} cards. Search to find the others.</p>}
                </>
            )}
            {dialog?.kind === 'new' && <NewCard onClose={() => setDialog(null)} onDone={() => done('The card is ready')} />}
            {dialog?.kind === 'stamps' && <ChangeStamps card={dialog.card} onClose={() => setDialog(null)} onDone={() => done('Stamps changed')} />}
            {dialog?.kind === 'history' && <History card={dialog.card} onClose={() => setDialog(null)} />}
        </div>
    );
}

const REWARDS: { value: RewardType; label: string }[] = [{ value: 'ITEM', label: 'Free dish' }, { value: 'AMOUNT', label: 'Rupees off' }, { value: 'PERCENT', label: '% off' }];

/** The menu comes 100 dishes at a time. */
const dishNames = async (branchId?: string) => {
    const names = new Set<string>();
    for (let page = 1, pages = 1; page <= pages; page++) {
        const result = await menuService.getMenuItemsPage({ branchId, page, limit: 100, excludeToppings: true });
        result.items.forEach((dish) => names.add(dish.name));
        pages = result.totalPages;
    }
    return [...names].sort();
};

function Setup({ saved, onSaved }: { saved: LoyaltyProgram; onSaved: () => void }) {
    const branchId = useAuthStore((state) => state.selectedBranchId);
    const { data: dishes } = useLoad(() => dishNames(branchId ?? undefined), [branchId]);
    const [isActive, setActive] = useState(saved.isActive);
    const [needed, setNeeded] = useState(String(saved.stampsNeeded));
    const [minSpend, setMinSpend] = useState(saved.minSpend ? String(saved.minSpend) : '');
    const [type, setType] = useState<RewardType>(saved.rewardType);
    const [value, setValue] = useState(saved.rewardValue ? String(saved.rewardValue) : '');
    const [item, setItem] = useState(saved.rewardItem ?? '');
    const [busy, setBusy] = useState(false);
    const count = Number(needed);
    const reward = type === 'ITEM' ? (item ? `a free ${item}` : 'a free dish') : type === 'PERCENT' ? `${value || 0}% off` : `${formatRs(Number(value || 0))} off`;

    const save = async (event: FormEvent) => {
        event.preventDefault();
        setBusy(true);
        try {
            await loyaltyService.saveProgram({ isActive, stampsNeeded: count, minSpend: Number(minSpend || 0), rewardType: type, rewardValue: Number(value || 0), rewardItem: item || null });
            toast.success(isActive ? 'Stamp cards are on' : 'Saved. Stamp cards are off.');
            onSaved();
        } catch (error) {
            toast.error(errorMessage(error, 'This could not be saved'));
        }
        setBusy(false);
    };

    return (
        <form onSubmit={save} className="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
            <div className="panel space-y-5 p-5">
                <SwitchRow label="Use stamp cards" hint="Staff can then give stamps when they take a payment." checked={isActive} onChange={setActive} />
                <div className="grid gap-4 sm:grid-cols-2">
                    <TextInput label="Stamps for a full card" type="number" min={2} max={50} required value={needed} onChange={(event) => setNeeded(event.target.value)} />
                    <TextInput label="Smallest bill that gets a stamp (Rs.)" type="number" min={0} step="0.01" placeholder="Any amount" value={minSpend} onChange={(event) => setMinSpend(event.target.value)} />
                </div>
                <Choice label="Reward" options={REWARDS} value={type} onChange={(next) => { setType(next); setValue(''); }} />
                {type === 'ITEM' ? (
                    <label className="block text-sm font-medium">
                        Which dish is free?
                        <select required value={item} onChange={(event) => setItem(event.target.value)} className={`${inputClass} mt-1.5 font-normal`}>
                            <option value="">Choose a dish</option>
                            {[...new Set([...(item ? [item] : []), ...(dishes ?? [])])].map((name) => <option key={name}>{name}</option>)}
                        </select>
                        <span className="mt-1 block text-[13px] font-normal text-[#5b6472]">One of it is taken off the bill. Other branches need a dish with the same name.</span>
                    </label>
                ) : (
                    <TextInput label={type === 'AMOUNT' ? 'How many rupees off?' : 'How many percent off the bill?'} type="number" required min={1} max={type === 'PERCENT' ? 100 : 1000000} step="0.01" value={value} onChange={(event) => setValue(event.target.value)} />
                )}
                <div className="flex justify-end border-t border-[#e5e8ec] pt-4"><Button type="submit" size="sm" isLoading={busy}>Save</Button></div>
            </div>
            <Panel title="How it works">
                <div className="space-y-3 p-4 text-sm">
                    {count >= 2 && count <= 50 && <StampRow stamps={Math.min(3, count - 1)} needed={count} />}
                    <p>Each paid bill{Number(minSpend) > 0 ? ` of ${formatRs(Number(minSpend))} or more` : ''} gives one stamp. After {count || 0} stamps the customer gets {reward}.</p>
                    <p className="text-[#5b6472]">At payment, staff type the customer&apos;s phone number. The card opens by itself the first time, and works in all your branches.</p>
                </div>
            </Panel>
        </form>
    );
}

function NewCard({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
    const [phone, setPhone] = useState('');
    const [name, setName] = useState('');
    return (
        <FormModal title="Add a card" size="sm" submitLabel="Add card" onClose={onClose} onSubmit={async () => { await loyaltyService.openCard(phone, name); onDone(); }}>
            <div className="space-y-4">
                <TextInput label="Phone number" type="tel" required value={phone} onChange={(event) => setPhone(event.target.value)} />
                <TextInput label="Name (optional)" maxLength={80} value={name} onChange={(event) => setName(event.target.value)} />
            </div>
        </FormModal>
    );
}

function ChangeStamps({ card, onClose, onDone }: { card: LoyaltyCard; onClose: () => void; onDone: () => void }) {
    const [mode, setMode] = useState<'add' | 'take'>('add');
    const [stamps, setStamps] = useState('1');
    const [note, setNote] = useState('');
    return (
        <FormModal title={`Stamps for ${card.name || card.phone}`} size="sm" onClose={onClose} onSubmit={async () => { await loyaltyService.addStamps(card.id, Number(stamps) * (mode === 'add' ? 1 : -1), note); onDone(); }}>
            <div className="space-y-4">
                <p className="text-sm">This card has {card.stamps} {card.stamps === 1 ? 'stamp' : 'stamps'}.</p>
                <Choice label="What to do" value={mode} onChange={setMode} options={[{ value: 'add', label: 'Add' }, { value: 'take', label: 'Take away' }]} />
                <TextInput label="How many?" type="number" min={1} max={50} required value={stamps} onChange={(event) => setStamps(event.target.value)} />
                <TextInput label="Why? (optional)" maxLength={200} placeholder="From a paper card" value={note} onChange={(event) => setNote(event.target.value)} hint="Shown in the activity log." />
            </div>
        </FormModal>
    );
}

function History({ card, onClose }: { card: LoyaltyCard; onClose: () => void }) {
    const { data, failed, reload } = useLoad(() => loyaltyService.history(card.id), [card.id]);
    return (
        <Modal isOpen onClose={onClose} title={card.name || card.phone} size="sm" theme="light">
            {!data ? <LoadState failed={failed} onRetry={() => void reload()} /> : data.length === 0 ? <p className="py-6 text-center text-sm text-[#5b6472]">Nothing on this card yet.</p> : (
                <ul className="max-h-[60vh] divide-y divide-[#e5e8ec] overflow-y-auto text-sm text-[#111727]">
                    {data.map((event) => (
                        <li key={event.id} className="flex justify-between gap-3 py-2.5">
                            <div>
                                <p className="font-medium">{event.kind === 'MANUAL' ? 'Changed by hand' : event.used ? `Reward: ${event.note}` : 'Paid bill'}{event.undoneAt && ' (undone)'}</p>
                                <p className="text-[13px] text-[#5b6472]">{formatDate(event.createdAt, 'd MMM yyyy, h:mm a')}{event.kind === 'MANUAL' && event.note && `, ${event.note}`}</p>
                            </div>
                            <span className="whitespace-nowrap font-semibold tabular-nums">{[event.earned && `+${event.earned}`, event.used && `-${event.used}`].filter(Boolean).join(', ')}</span>
                        </li>
                    ))}
                </ul>
            )}
        </Modal>
    );
}
