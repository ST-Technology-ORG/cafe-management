import Icon from '@/components/shell/Icon';
import { cn } from '@/lib/utils/cn';

/** The card as customers know it: filled circles for stamps, and a gift at the end. */
export default function StampRow({ stamps, needed }: { stamps: number; needed: number }) {
    return (
        <div role="img" aria-label={`${stamps} of ${needed} stamps`} className="flex flex-wrap gap-1.5">
            {Array.from({ length: needed }, (_, index) => {
                const filled = index < stamps;
                return (
                    <span key={index} className={cn('grid h-7 w-7 place-items-center rounded-full border text-xs font-semibold', filled ? 'border-brand-600 bg-brand-600 text-white' : 'border-dashed border-[#8b94a1] bg-white text-[#5b6472]')}>
                        {filled ? <Icon name="cup" className="h-4 w-4" /> : index === needed - 1 ? <Icon name="gift" className="h-4 w-4" /> : index + 1}
                    </span>
                );
            })}
        </div>
    );
}
