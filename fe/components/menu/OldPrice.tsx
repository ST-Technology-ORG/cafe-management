import { MenuItem } from '@/lib/types';
import { formatRs } from '@/lib/utils/currency';

/** Beside a reduced price: the price before, crossed out, and how much is off. */
export default function OldPrice({ item }: { item: Pick<MenuItem, 'regularPrice' | 'discountPercentage'> }) {
    if (!(item.discountPercentage > 0)) return null;
    return (
        <span className="ml-1.5 whitespace-nowrap text-xs font-medium">
            <s className="text-[#5b6472]"><span className="sr-only">Before: </span>{formatRs(item.regularPrice)}</s>
            <span className="ml-1.5 rounded bg-[#d6f2e1] px-1.5 py-0.5 text-[#14603a]">{item.discountPercentage}% off</span>
        </span>
    );
}
