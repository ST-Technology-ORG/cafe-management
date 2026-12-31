'use client';

import { FormEvent, useRef, useState } from 'react';
import LoadState from '@/components/operations/LoadState';
import { PageHeader, Panel } from '@/components/operations/ui';
import Button from '@/components/ui/Button';
import Spinner from '@/components/ui/Spinner';
import Switch from '@/components/ui/Switch';
import { AiSettings, Answer, insightsService } from '@/lib/api/insights-service';
import { errorMessage } from '@/lib/api/operations-service';
import { useLoad } from '@/lib/hooks/use-load';
import { useAuthStore } from '@/lib/store/auth-store';
import { toast } from '@/lib/store/toast-store';
import { inPlan } from '@/lib/utils/features';

const STARTERS = ['Why were sales different this week?', 'What should I buy for tomorrow?', 'Which dishes should I change the price of?', 'यो हप्ता बिक्री कस्तो रह्यो?'];

function Morning({ summary, settings, viewing, onChange }: { summary: string | null; settings: AiSettings; viewing: boolean; onChange: () => Promise<void> }) {
    const [busy, setBusy] = useState(false);
    const run = async (action: () => Promise<unknown>, fallback: string) => {
        setBusy(true);
        try {
            await action();
            await onChange();
        } catch (error) {
            toast.error(errorMessage(error, fallback));
        }
        setBusy(false);
    };
    const save = (change: Partial<AiSettings>) => run(() => insightsService.saveSettings({ morningSummary: settings.morningSummary, language: settings.language, ...change }), 'This could not be saved');
    return (
        <Panel title="This morning">
            <div className="space-y-4 p-4 text-sm">
                {summary ? <p className="whitespace-pre-line leading-relaxed">{summary}</p> : (
                    <Button size="sm" variant="outline" isLoading={busy} disabled={viewing} onClick={() => void run(insightsService.makeSummary, 'The summary could not be made')}>Make today&apos;s summary</Button>
                )}
                <div className="flex items-center justify-between gap-3 border-t border-[#e5e8ec] pt-4">
                    <div><p className="font-medium">Email it to me every morning</p>{!settings.emailWorks && <p className="text-[13px] text-[#8a5300]">Emails are not set up on the server yet.</p>}</div>
                    <Switch label="Email the summary every morning" checked={settings.morningSummary} disabled={busy || viewing} onChange={(morningSummary) => void save({ morningSummary })} />
                </div>
                <label className="flex items-center justify-between gap-3">Language of the summary
                    <select value={settings.language} disabled={busy || viewing} onChange={(event) => void save({ language: event.target.value as AiSettings['language'] })} className="h-10 rounded-lg border px-3">
                        <option value="en">English</option>
                        <option value="ne">नेपाली</option>
                    </select>
                </label>
            </div>
        </Panel>
    );
}

export default function AssistantPage() {
    const branchId = useAuthStore((state) => state.selectedBranchId);
    const viewing = useAuthStore((state) => Boolean(state.user?.viewing));
    const canAsk = useAuthStore((state) => inPlan(state.user, 'ai.ask'));
    const hasSummary = useAuthStore((state) => inPlan(state.user, 'ai.summary'));
    const { data, failed, reload } = useLoad(() => insightsService.assistant(), []);
    const [turns, setTurns] = useState<(Answer & { question: string })[]>([]);
    const [asking, setAsking] = useState('');
    const [text, setText] = useState('');
    const [error, setError] = useState('');
    const end = useRef<HTMLDivElement>(null);
    if (!data) return <LoadState failed={failed} onRetry={() => void reload()} />;
    const { used, limit } = data.usage;

    const ask = async (question: string) => {
        if (!branchId || asking || !question.trim()) return;
        setAsking(question);
        setText('');
        setError('');
        requestAnimationFrame(() => end.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }));
        try {
            const answer = await insightsService.ask(branchId, question, turns.slice(-4).map((turn) => ({ question: turn.question, answer: turn.answer })));
            setTurns((all) => [...all, { question, ...answer }]);
        } catch (reason) {
            setError(errorMessage(reason, 'The AI did not answer. Try again.'));
            setText(question);
        }
        setAsking('');
        void reload();
    };
    const suggestions = turns.length ? turns[turns.length - 1].questions : STARTERS;
    const bubble = 'ml-auto w-fit max-w-[85%] whitespace-pre-line rounded-2xl rounded-br-sm bg-brand-600 px-4 py-2.5 text-white';

    return (
        <>
            <PageHeader title="AI manager" description={canAsk ? 'Ask about your cafe in Nepali or English. It answers from your own numbers.' : 'A short summary of your cafe every morning, from your own numbers.'} />
            <div className={`grid items-start gap-4 ${canAsk && hasSummary ? 'lg:grid-cols-[2fr_1fr]' : ''}`}>
                {canAsk && <section className="panel flex flex-col text-sm">
                    <div aria-live="polite" className="min-h-64 flex-1 space-y-4 p-4">
                        {turns.length === 0 && !asking && <p className="py-10 text-center text-[#5b6472]">{data.isOn ? 'What would you like to know?' : 'The AI is switched off on the server.'}</p>}
                        {turns.map((turn, index) => (
                            <div key={index} className="space-y-3">
                                <p className={bubble}>{turn.question}</p>
                                <div className="max-w-[92%] space-y-3 rounded-2xl rounded-bl-sm bg-[#f5f7f9] px-4 py-3 leading-relaxed">
                                    <p className="whitespace-pre-line">{turn.answer}</p>
                                    {turn.steps.length > 0 && <ul className="list-disc space-y-1 pl-5">{turn.steps.map((step) => <li key={step}>{step}</li>)}</ul>}
                                </div>
                            </div>
                        ))}
                        {asking && <><p className={bubble}>{asking}</p><p role="status" className="flex items-center gap-3 text-[#5b6472]"><Spinner size="sm" /> Looking at your numbers...</p></>}
                        {error && <p role="alert" className="rounded-lg bg-[#fde0e3] p-3 text-[#9b1c2c]">{error}</p>}
                        <div ref={end} />
                    </div>
                    <div className="space-y-3 border-t border-[#e5e8ec] p-4">
                        {!asking && suggestions.length > 0 && (
                            <div className="flex flex-wrap gap-2">
                                {suggestions.map((question) => <button key={question} type="button" disabled={viewing || !data.isOn} onClick={() => void ask(question)} className="min-h-9 rounded-full border border-[#d5dae1] px-3 text-left text-[13px] font-medium hover:bg-[#f5f7f9] disabled:opacity-50">{question}</button>)}
                            </div>
                        )}
                        <form onSubmit={(event: FormEvent) => { event.preventDefault(); void ask(text); }} className="flex gap-2">
                            <input value={text} onChange={(event) => setText(event.target.value)} maxLength={500} placeholder="Ask a question" aria-label="Your question" className="h-11 min-w-0 flex-1 rounded-lg border px-3" />
                            <Button type="submit" size="sm" isLoading={Boolean(asking)} disabled={viewing || !data.isOn || !text.trim()}>Ask</Button>
                        </form>
                        <p className="text-[13px] text-[#5b6472]">{limit === null ? `${used} used this month.` : `${used} of ${limit} used this month, menu photos included.`} The AI can be wrong, so check important numbers.</p>
                    </div>
                </section>}
                {hasSummary && <Morning summary={data.summary} settings={data.settings} viewing={viewing} onChange={reload} />}
            </div>
        </>
    );
}
