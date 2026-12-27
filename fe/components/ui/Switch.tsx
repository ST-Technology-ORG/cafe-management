import { cn } from '@/lib/utils/cn';

/** On or off. The label belongs next to it; `label` is what screen readers say. */
export default function Switch({ checked, onChange, label, disabled }: { checked: boolean; onChange: (checked: boolean) => void; label: string; disabled?: boolean }) {
    return (
        <button
            type="button"
            role="switch"
            aria-checked={checked}
            aria-label={label}
            disabled={disabled}
            onClick={() => onChange(!checked)}
            className={cn('relative h-7 w-12 flex-none rounded-full transition-colors motion-reduce:transition-none disabled:cursor-not-allowed disabled:opacity-60', checked ? 'bg-brand-600' : 'bg-[#8b94a1]')}
        >
            <span className={cn('absolute left-1 top-1 h-5 w-5 rounded-full bg-white transition-transform motion-reduce:transition-none', checked && 'translate-x-5')} />
        </button>
    );
}
