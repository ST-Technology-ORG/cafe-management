import { InputHTMLAttributes, ReactNode } from 'react';
import Switch from '@/components/ui/Switch';

export const inputClass = 'h-11 w-full rounded-lg border border-gray-300 bg-white px-3 text-sm text-[#111727]';

export function TextInput({ label, hint, ...props }: InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string }) {
    return (
        <label className="block text-sm font-medium">
            {label}
            <input {...props} className={`${inputClass} mt-1.5 font-normal`} />
            {hint && <span className="mt-1 block text-[13px] font-normal text-[#5b6472]">{hint}</span>}
        </label>
    );
}

export function SwitchRow({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange: (checked: boolean) => void }) {
    return (
        <div className="flex min-h-14 items-center justify-between gap-4 border-b border-[#e5e8ec] py-2.5 last:border-0">
            <div>
                <p className="text-sm font-medium">{label}</p>
                {hint && <p className="text-[13px] text-[#5b6472]">{hint}</p>}
            </div>
            <Switch checked={checked} onChange={onChange} label={label} />
        </div>
    );
}

export function Choice<T extends string | number>({ label, hint, options, value, onChange }: { label: string; hint?: string; options: { value: T; label: ReactNode }[]; value: T; onChange: (value: T) => void }) {
    return (
        <fieldset>
            <legend className="mb-1.5 text-sm font-medium">{label}</legend>
            <div className="flex flex-wrap gap-2">
                {options.map((option) => (
                    <button key={option.value} type="button" aria-pressed={value === option.value} onClick={() => onChange(option.value)} className={`min-h-11 min-w-14 flex-1 rounded-lg border px-3 text-sm font-semibold ${value === option.value ? 'border-brand-600 bg-brand-50 text-brand-700' : 'border-gray-300 bg-white text-[#111727] hover:border-gray-400'}`}>{option.label}</button>
                ))}
            </div>
            {hint && <p className="mt-1 text-[13px] text-[#5b6472]">{hint}</p>}
        </fieldset>
    );
}
