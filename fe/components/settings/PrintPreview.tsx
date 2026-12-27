/* eslint-disable @next/next/no-img-element -- the logo is an upload of any size, shown exactly as printed */
import { PrintSettings } from '@/lib/api/settings-service';
import { formatDate } from '@/lib/utils/format';
import { resolveImageUrl } from '@/lib/utils/image';

const DISHES = [{ name: 'Chicken Momo', quantity: 2, price: 180 }, { name: 'Coke', quantity: 1, price: 80 }];
const TOTAL = 440;

/** An example of what the printer will make, updated while typing. */
export default function PrintPreview({ kind, settings, now }: { kind: 'bill' | 'kitchen'; settings: PrintSettings; now: Date }) {
    const width = settings.paperWidth < 80 ? 'w-[210px] text-[11px]' : 'w-[290px] text-xs';
    return (
        <div className="grid place-items-center rounded-lg bg-[#e5e8ec] p-5">
            <div className={`${width} bg-white px-3.5 py-5 leading-snug text-black shadow-sm`}>{kind === 'bill' ? <Bill settings={settings} now={now} /> : <Kitchen settings={settings} now={now} />}</div>
        </div>
    );
}

function Bill({ settings, now }: { settings: PrintSettings; now: Date }) {
    const logo = settings.billShowLogo ? resolveImageUrl(settings.logoUrl ?? undefined) : null;
    return (
        <>
            <div className="mb-3 text-center">
                {logo && <img src={logo} alt="" className="mx-auto mb-1.5 h-14 w-14 object-contain" />}
                <p className="break-words text-base font-bold">{settings.billName || settings.usual.billName}</p>
                <p className="break-words">{settings.billAddress || settings.usual.billAddress}</p>
                {settings.billPhone && <p>Phone: {settings.billPhone}</p>}
            </div>
            <p className="mb-1 text-center text-lg">Table 4</p>
            <p>Order: #A1B2C3</p>
            <p>{formatDate(now, 'd MMM yyyy, h:mm a')}</p>
            {settings.billShowCustomer && <><p>Customer: Sita</p><p>Phone: 9800000000</p></>}
            <ul className="my-2 space-y-1 border-y border-black py-2">
                {DISHES.map((dish) => <li key={dish.name} className="flex justify-between gap-2"><span>{dish.quantity}x {dish.name}</span><span>{(dish.quantity * dish.price).toFixed(2)}</span></li>)}
            </ul>
            <p className="flex justify-between text-sm font-bold"><span>Total</span><span>{TOTAL.toFixed(2)}</span></p>
            <p className="mt-3 whitespace-pre-line break-words text-center">{settings.billFooter || settings.usual.billFooter}</p>
            {settings.billShowQr && (
                <div className="mt-3 text-center">
                    <div className="mx-auto grid h-24 w-24 place-items-center border border-dashed border-black text-[11px]">Payment QR</div>
                    <p className="mt-1">Scan to pay Rs. {TOTAL.toFixed(2)}</p>
                </div>
            )}
        </>
    );
}

function Kitchen({ settings, now }: { settings: PrintSettings; now: Date }) {
    const large = settings.kotLargeText;
    return (
        <>
            <p className={`text-center font-bold ${large ? 'text-[26px]' : 'text-lg'}`}>Table 4</p>
            <p className="mb-2 text-center">KOT | #A1B2C3 | {formatDate(now, 'h:mm a')}{settings.kotShowCustomer && ' | Sita'}</p>
            <ul className={`border-y-2 border-dashed border-black font-bold ${large ? 'text-[19px]' : 'text-sm'}`}>
                {DISHES.map((dish) => <li key={dish.name} className={`flex gap-2.5 ${large ? 'py-1.5' : 'py-0.5'}`}><span>{dish.quantity}x</span><span>{dish.name}</span></li>)}
            </ul>
        </>
    );
}
