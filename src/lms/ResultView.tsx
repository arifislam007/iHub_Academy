import { useEffect, useState } from 'react';
import { ArrowLeft, CheckCircle2, CircleSlash, Info, XCircle } from 'lucide-react';
import { api, bn, bnDateTime, findModule, go, resultCache, type AttemptLookup, type Me, type QuizResult } from './api';
import { DayIcon, pct, ProgressRing, Spinner } from './ui';

const LETTERS = ['ক', 'খ', 'গ', 'ঘ'];

function message(p: number) {
  if (p >= 80) return { title: 'চমৎকার!', text: 'খুব ভালো করেছেন। এভাবেই এগিয়ে চলুন।' };
  if (p >= 60) return { title: 'ভালো হয়েছে!', text: 'আরেকটু অনুশীলন করলে আরও ভালো হবে।' };
  if (p >= 40) return { title: 'চলনসই', text: 'আজকের বিষয়গুলো আবার দেখে নিন।' };
  return { title: 'আরও অনুশীলন দরকার', text: 'ভুলগুলো দেখে নিন এবং ট্রেইনারের সাহায্য নিন।' };
}

type Filter = 'all' | 'wrong';

export function ResultView({ attemptId, me }: { attemptId: number; me: Me }) {
  const [result, setResult] = useState<QuizResult | null>(() => resultCache.get(attemptId) ?? null);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<Filter>('all');

  useEffect(() => {
    if (result) return;
    api<AttemptLookup>(`/attempts/${attemptId}`)
      .then((data) => {
        if (data.state === 'in_progress') go(`#/quiz/${attemptId}`);
        else setResult(data.result);
      })
      .catch((err) => setError(err instanceof Error ? err.message : 'লোড করা যায়নি।'));
  }, [attemptId, result]);

  if (error) {
    return (
      <div className="surface-card mx-auto max-w-xl p-8 text-center">
        <p className="text-ink/80">{error}</p>
        <a href="#/" className="brand-button-secondary mt-5">ড্যাশবোর্ডে ফিরে যান</a>
      </div>
    );
  }
  if (!result) return <Spinner />;

  const info = findModule(me, result.moduleId);
  const p = pct(result.score, result.maxScore);
  const msg = message(p);
  const correct = result.review.filter((r) => r.isCorrect).length;
  const skipped = result.review.filter((r) => r.chosen === null).length;
  const wrong = result.review.length - correct - skipped;
  const items = result.review.map((r, i) => ({ ...r, n: i + 1 })).filter((r) => filter === 'all' || !r.isCorrect);

  return (
    <div className="space-y-6">
      <a href="#/" className="inline-flex items-center gap-2 font-semibold text-ink/70 hover:text-shonar">
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        ড্যাশবোর্ড
      </a>

      <div className="grid gap-6 lg:grid-cols-[360px_minmax(0,1fr)] lg:items-start xl:grid-cols-[400px_minmax(0,1fr)]">
        {/* Summary */}
        <aside className="space-y-5 lg:sticky lg:top-8">
          <section className="overflow-hidden rounded-[2rem] bg-shonar text-white shadow-[0_24px_60px_-28px_rgba(11,110,79,0.8)]">
            <div className="flex flex-col items-center px-6 pb-6 pt-7 text-center">
              <p className="flex items-center gap-2 text-sm text-white/80">
                <DayIcon day={info?.module.day ?? 0} className="h-4 w-4" />
                {info ? `দিন ${bn(info.module.day)} · ` : ''}
                {result.kind === 'final' ? 'ফাইনাল পরীক্ষা' : 'দৈনিক কুইজ'}
              </p>
              <div className="mt-5">
                <ProgressRing
                  value={result.score}
                  max={result.maxScore}
                  size={170}
                  stroke={14}
                  tone="dark"
                  label={
                    <>
                      <span className="text-5xl font-bold tabular-nums">{bn(result.score)}</span>
                      <span className="text-sm text-white/80">/{bn(result.maxScore)} নম্বর</span>
                    </>
                  }
                />
              </div>
              <p className="mt-4 text-2xl font-bold">{msg.title}</p>
              <p className="mt-1 text-white/85">{msg.text}</p>
            </div>
            <div className="grid grid-cols-3 divide-x divide-white/15 border-t border-white/15 bg-black/10 text-center">
              <div className="py-3"><p className="text-xl font-bold">{bn(correct)}</p><p className="text-xs text-white/75">সঠিক</p></div>
              <div className="py-3"><p className="text-xl font-bold">{bn(wrong)}</p><p className="text-xs text-white/75">ভুল</p></div>
              <div className="py-3"><p className="text-xl font-bold">{bn(skipped)}</p><p className="text-xs text-white/75">উত্তর দেননি</p></div>
            </div>
          </section>

          <div className="rounded-3xl border border-ink/10 bg-white p-5 text-sm text-ink/70">
            <p>
              <span className="font-semibold text-ink">{bn(p)}%</span> · জমা: {bnDateTime(result.submittedAt)}
              {result.autoSubmitted && ' (সময় শেষে স্বয়ংক্রিয়ভাবে জমা)'}
            </p>
            <p className="mt-1">এই ফলাফল আপনার প্রোফাইলে সংরক্ষিত আছে।</p>
          </div>

          {!result.answersRevealed && (
            <p className="flex gap-3 rounded-3xl border border-shonar/20 bg-mint p-5 text-sm text-ink/80">
              <Info className="mt-0.5 h-5 w-5 shrink-0 text-shonar" aria-hidden="true" />
              <span>
                সবার পরীক্ষা শেষ হলে সঠিক উত্তর দেখা যাবে
                {result.revealAt ? ` (${bnDateTime(result.revealAt)}-এর পর)` : ''}। এখন শুধু কোনটি সঠিক/ভুল হয়েছে তা দেখানো হচ্ছে।
              </span>
            </p>
          )}

          <a href="#/" className="brand-button-green hidden w-full lg:flex">ড্যাশবোর্ডে ফিরে যান</a>
        </aside>

        {/* Answer sheet */}
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-xl font-bold sm:text-2xl">উত্তরপত্র</h2>
            <div className="flex rounded-full bg-white p-1 ring-1 ring-ink/10" role="tablist" aria-label="ফিল্টার">
              {([['all', `সব (${bn(result.review.length)})`], ['wrong', `ভুল ও বাদ (${bn(wrong + skipped)})`]] as const).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  role="tab"
                  aria-selected={filter === id}
                  onClick={() => setFilter(id)}
                  className={`rounded-full px-4 py-1.5 text-sm font-semibold ${filter === id ? 'bg-shonar text-white' : 'text-ink/70'}`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {!items.length && (
            <p className="rounded-3xl bg-mint p-6 text-center font-semibold text-shonar">সব প্রশ্নের উত্তর সঠিক হয়েছে! 🎉</p>
          )}

          <div className="grid gap-4 2xl:grid-cols-2">
            {items.map((r) => (
              <article key={r.n} className={`rounded-3xl border-2 bg-white p-5 ${r.isCorrect ? 'border-shonar/25' : r.chosen === null ? 'border-ink/10' : 'border-red-200'}`}>
                <div className="flex items-start gap-3">
                  {r.isCorrect ? (
                    <CheckCircle2 className="mt-0.5 h-6 w-6 shrink-0 text-shonar" aria-label="সঠিক" />
                  ) : r.chosen === null ? (
                    <CircleSlash className="mt-0.5 h-6 w-6 shrink-0 text-ink/40" aria-label="উত্তর দেননি" />
                  ) : (
                    <XCircle className="mt-0.5 h-6 w-6 shrink-0 text-red-600" aria-label="ভুল" />
                  )}
                  <p className="font-semibold leading-relaxed">
                    {bn(r.n)}. {r.prompt}
                  </p>
                </div>
                <ul className="mt-3 grid gap-2 pl-9 text-sm sm:grid-cols-2">
                  {r.options.map((opt, j) => {
                    const chosen = r.chosen === j;
                    const isAnswer = r.correct === j;
                    const good = isAnswer || (chosen && r.isCorrect);
                    return (
                      <li
                        key={j}
                        className={`rounded-xl px-3 py-2 ${good ? 'bg-mint font-semibold text-shonar' : chosen ? 'bg-red-50 font-semibold text-red-800' : 'bg-ink/[0.03] text-ink/70'}`}
                      >
                        {LETTERS[j]}. {opt}
                        {chosen && <span className="block text-xs font-normal">আপনার উত্তর</span>}
                        {isAnswer && !chosen && <span className="block text-xs font-normal">সঠিক উত্তর</span>}
                      </li>
                    );
                  })}
                </ul>
              </article>
            ))}
          </div>

          <a href="#/" className="brand-button-green w-full lg:hidden">ড্যাশবোর্ডে ফিরে যান</a>
        </section>
      </div>
    </div>
  );
}
