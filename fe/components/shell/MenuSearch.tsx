'use client';

import { KeyboardEvent, useEffect, useId, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { cn } from '@/lib/utils/cn';
import Icon from './Icon';
import { allPages, NavItem } from './navigation';

/** Jump to any page by name. Mount it to open it. */
export default function MenuSearch({ nav, onClose }: { nav: NavItem[]; onClose: () => void }) {
    const router = useRouter();
    const dialog = useRef<HTMLDialogElement>(null);
    const listId = useId();
    const [query, setQuery] = useState('');
    const [selected, setSelected] = useState(0);
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const pages = allPages(nav).filter((page) => {
        const text = `${page.section ?? ''} ${page.name}`.toLowerCase();
        return words.every((word) => text.includes(word));
    });

    useEffect(() => {
        const element = dialog.current;
        element?.showModal();
        return () => element?.close();
    }, []);

    useEffect(() => {
        document.getElementById(`${listId}-${selected}`)?.scrollIntoView({ block: 'nearest' });
    }, [listId, selected]);

    const open = (href: string) => {
        onClose();
        router.push(href);
    };

    const onKeyDown = (event: KeyboardEvent) => {
        if (event.key === 'Enter' && pages[selected]) {
            event.preventDefault();
            open(pages[selected].href);
        } else if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && pages.length) {
            event.preventDefault();
            setSelected((selected + (event.key === 'ArrowDown' ? 1 : -1) + pages.length) % pages.length);
        }
    };

    return (
        <dialog
            ref={dialog}
            aria-label="Search the menu"
            onCancel={onClose}
            onClick={(event) => event.target === event.currentTarget && onClose()}
            className="mx-auto mt-[12vh] w-[min(34rem,calc(100vw-2rem))] overflow-hidden rounded-xl border border-[#e5e8ec] bg-white p-0 text-[#111727] shadow-2xl backdrop:bg-black/40"
        >
            <div className="flex items-center gap-2 border-b border-[#e5e8ec] p-3">
                <Icon name="search" className="ml-1 h-4 w-4 text-[#5b6472]" />
                <input
                    autoFocus
                    role="combobox"
                    aria-expanded="true"
                    aria-controls={listId}
                    aria-activedescendant={pages[selected] ? `${listId}-${selected}` : undefined}
                    aria-label="Page name"
                    placeholder="Go to a page"
                    value={query}
                    onChange={(event) => {
                        setQuery(event.target.value);
                        setSelected(0);
                    }}
                    onKeyDown={onKeyDown}
                    className="h-9 min-w-0 flex-1 rounded-lg border px-3 text-sm"
                />
                <button type="button" onClick={onClose} aria-label="Close search" className="grid h-9 w-9 place-items-center rounded-lg hover:bg-[#f5f7f9]">
                    <Icon name="close" className="h-4 w-4" />
                </button>
            </div>
            <div id={listId} role="listbox" aria-label="Pages" className="max-h-[50vh] overflow-y-auto p-2">
                {pages.map((page, index) => (
                    <div
                        key={page.href}
                        id={`${listId}-${index}`}
                        role="option"
                        aria-selected={index === selected}
                        onPointerMove={() => setSelected(index)}
                        onClick={() => open(page.href)}
                        className={cn('flex min-h-10 cursor-pointer items-center gap-3 rounded-lg px-3 text-sm', index === selected && 'bg-brand-50 text-brand-700')}
                    >
                        <Icon name={page.icon} className="h-4 w-4" />
                        <span className="flex-1">{page.name}</span>
                        {page.section && <span className="text-xs text-[#5b6472]">{page.section}</span>}
                    </div>
                ))}
                {!pages.length && <p className="px-3 py-8 text-center text-sm text-[#5b6472]">No page matches “{query}”.</p>}
            </div>
        </dialog>
    );
}
