'use client';

import { useState } from 'react';
import Button from '@/components/ui/Button';
import Modal from '@/components/ui/Modal';
import Spinner from '@/components/ui/Spinner';
import { insightsService, PhotoDish } from '@/lib/api/insights-service';
import { errorMessage } from '@/lib/api/operations-service';
import { toast } from '@/lib/store/toast-store';

const MAX_PHOTOS = 4;
const MAX_SIDE = 2000;

/** Phone photos are far bigger than needed to read a menu, and too big to send on a slow connection. */
const shrink = async (file: File): Promise<Blob> => {
    const image = await createImageBitmap(file);
    const scale = Math.min(1, MAX_SIDE / Math.max(image.width, image.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(image.width * scale);
    canvas.height = Math.round(image.height * scale);
    const context = canvas.getContext('2d')!;
    // A see-through picture would turn black.
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('This photo cannot be read'))), 'image/jpeg', 0.85));
};

interface Row {
    id: number;
    keep: boolean;
    name: string;
    category: string;
    price: string;
    description: string;
    exists: boolean;
}
const toRow = (dish: PhotoDish, id: number): Row => ({ ...dish, id, keep: !dish.exists, price: dish.price ? String(dish.price) : '' });

/** Takes photos of a paper menu, lets the AI read them, and adds what the owner has checked. */
export default function MenuFromPhoto({ branchId, disabled, onAdded }: { branchId: string; disabled?: boolean; onAdded: () => void }) {
    const [open, setOpen] = useState(false);
    const [busy, setBusy] = useState<'read' | 'save' | null>(null);
    const [rows, setRows] = useState<Row[] | null>(null);
    const [error, setError] = useState('');
    const close = () => {
        if (busy) return;
        setOpen(false);
        setRows(null);
        setError('');
    };
    const read = async (files: File[]) => {
        if (!files.length) return;
        if (files.length > MAX_PHOTOS) return setError(`Choose up to ${MAX_PHOTOS} photos at a time.`);
        setBusy('read');
        setError('');
        try {
            const photos = await Promise.all(files.map((file) => shrink(file).catch(() => { throw new Error(`${file.name} cannot be read. Use a JPG or PNG photo.`); })));
            setRows((await insightsService.readMenu(branchId, photos)).map(toRow));
        } catch (reason) {
            setError(errorMessage(reason, 'The photo could not be read'));
        }
        setBusy(null);
    };
    const change = (id: number, data: Partial<Row>) => setRows((all) => all!.map((row) => (row.id === id ? { ...row, ...data } : row)));
    const kept = rows?.filter((row) => row.keep) ?? [];
    const missing = kept.filter((row) => !(Number(row.price) > 0) || !row.name.trim()).length;
    const save = async () => {
        setBusy('save');
        setError('');
        try {
            const { added, skipped } = await insightsService.saveMenu(branchId, kept.map(({ name, category, price, description }) => ({ name, category, price: Number(price), description })));
            toast.success(`Added ${added} ${added === 1 ? 'dish' : 'dishes'}${skipped ? `. ${skipped} were on the menu already` : ''}`);
            setBusy(null);
            setOpen(false);
            setRows(null);
            return onAdded();
        } catch (reason) {
            setError(errorMessage(reason, 'The dishes could not be saved'));
        }
        setBusy(null);
    };
    const input = 'h-10 w-full rounded-lg border px-2 text-sm';

    return (
        <>
            <Button size="sm" variant="outline" className="min-h-10" disabled={disabled} onClick={() => setOpen(true)}>Menu from a photo</Button>
            <Modal isOpen={open} onClose={close} title="Menu from a photo" size="xl" theme="light">
                {busy === 'read' ? <div role="status" className="flex flex-col items-center gap-4 py-12 text-sm"><Spinner size="lg" />Reading your menu. This can take a minute.</div> : !rows ? (
                    <div className="space-y-4 text-sm">
                        <p>Take a photo of your paper menu, straight from above and in good light. The AI fills in the dishes and prices, and you check them before anything is saved.</p>
                        <label className="flex min-h-28 cursor-pointer flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed border-[#d5dae1] p-4 text-center hover:bg-[#f5f7f9]">
                            <span className="font-semibold text-brand-600">Take or choose photos</span>
                            <span className="text-[13px] text-[#5b6472]">Up to {MAX_PHOTOS}, one page in each. Counts as one AI use.</span>
                            <input type="file" accept="image/*" multiple className="sr-only" onChange={(event) => { void read([...(event.target.files ?? [])]); event.target.value = ''; }} />
                        </label>
                    </div>
                ) : (
                    <div className="text-sm">
                        <p className="mb-3">Check the names and prices. {rows.some((row) => row.exists) && 'Dishes that are on your menu already are not ticked. '}{missing > 0 && <b className="text-[#8a5300]">{missing} still {missing === 1 ? 'needs' : 'need'} a price.</b>}</p>
                        <ul className="max-h-[50vh] space-y-2 overflow-y-auto pr-1">
                            {rows.map((row) => (
                                <li key={row.id} className={`grid grid-cols-[auto_1fr_6rem] items-center gap-2 sm:grid-cols-[auto_2fr_1fr_6rem] ${row.keep ? '' : 'opacity-50'}`}>
                                    <input type="checkbox" checked={row.keep} disabled={row.exists} onChange={(event) => change(row.id, { keep: event.target.checked })} aria-label={`Add ${row.name}`} className="h-4 w-4" />
                                    <input value={row.name} disabled={row.exists} maxLength={100} onChange={(event) => change(row.id, { name: event.target.value })} aria-label="Dish" className={input} />
                                    <input value={row.category} disabled={row.exists} maxLength={60} onChange={(event) => change(row.id, { category: event.target.value })} aria-label="Category" className={`${input} hidden sm:block`} />
                                    <input type="number" min="1" step="any" value={row.price} disabled={row.exists} placeholder="Price" onChange={(event) => change(row.id, { price: event.target.value })} aria-label={`Price of ${row.name}`} className={`${input} ${row.keep && !(Number(row.price) > 0) ? '!border-[#b42336]' : ''}`} />
                                </li>
                            ))}
                        </ul>
                        <div className="mt-5 flex justify-end gap-3">
                            <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => setRows(null)}>Other photos</Button>
                            <Button size="sm" isLoading={busy === 'save'} disabled={busy !== null || kept.length === 0 || missing > 0} onClick={() => void save()}>Add {kept.length} {kept.length === 1 ? 'dish' : 'dishes'}</Button>
                        </div>
                    </div>
                )}
                {error && <p role="alert" className="mt-4 rounded-lg bg-[#fde0e3] p-3 text-sm text-[#9b1c2c]">{error}</p>}
            </Modal>
        </>
    );
}
