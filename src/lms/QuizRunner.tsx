import { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2, ChevronLeft, ChevronRight, CloudOff, Keyboard, Loader2, Send, Timer } from 'lucide-react';
import {
  api, ApiError, attemptCache, bn, findModule, go, resultCache,
  type Attempt, type AttemptLookup, type Me, type QuizResult,
} from './api';
import { DayIcon, ProgressBar, Spinner } from './ui';

const LETTERS = ['ক', 'খ', 'গ', 'ঘ'];
const SAVE_DELAY_MS = 800;

function formatLeft(ms: number) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return bn(`${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`);
}

export function QuizRunner({ attemptId, me }: { attemptId: number; me: Me }) {
  const [attempt, setAttempt] = useState<Attempt | null>(() => attemptCache.get(attemptId) ?? null);
  const [loadError, setLoadError] = useState('');
  const [answers, setAnswers] = useState<Record<string, number>>(() => attemptCache.get(attemptId)?.answers ?? {});
  const [index, setIndex] = useState(0);
  const [left, setLeft] = useState<number | null>(null);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'offline'>('idle');
  const [confirming, setConfirming] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');

  const answersRef = useRef(answers);
  const dirtyRef = useRef(false);
  const saveTimer = useRef<number | undefined>(undefined);
  const tabSwitches = useRef(0);
  const offset = useRef(0);
  const finished = useRef(false);

  // Load (or resume) the attempt
  useEffect(() => {
    if (attempt) return;
    api<AttemptLookup>(`/attempts/${attemptId}`)
      .then((data) => {
        if (data.state === 'submitted') {
          resultCache.set(attemptId, data.result);
          go(`#/result/${attemptId}`);
          return;
        }
        setAttempt(data.attempt);
        setAnswers(data.attempt.answers);
        answersRef.current = data.attempt.answers;
      })
      .catch((err) => setLoadError(err instanceof Error ? err.message : 'লোড করা যায়নি।'));
  }, [attempt, attemptId]);

  useEffect(() => {
    if (attempt) {
      attemptCache.delete(attemptId);
      offset.current = Date.parse(attempt.serverNow) - Date.now();
    }
  }, [attempt, attemptId]);

  const save = useCallback(async () => {
    if (!dirtyRef.current || finished.current) return;
    dirtyRef.current = false;
    setSaveState('saving');
    try {
      await api(`/attempts/${attemptId}/answers`, {
        method: 'PUT',
        body: { answers: answersRef.current, tabSwitches: tabSwitches.current },
      });
      setSaveState('saved');
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        // Time ran out on the server: show the result
        finished.current = true;
        go(`#/result/${attemptId}`);
        return;
      }
      dirtyRef.current = true;
      setSaveState('offline');
      window.clearTimeout(saveTimer.current);
      saveTimer.current = window.setTimeout(save, 5000);
    }
  }, [attemptId]);

  const submit = useCallback(async (auto = false) => {
    if (finished.current) return;
    setSubmitting(true);
    setSubmitError('');
    window.clearTimeout(saveTimer.current);
    try {
      const result = await api<QuizResult>(`/attempts/${attemptId}/submit`, {
        method: 'POST',
        body: { answers: answersRef.current, tabSwitches: tabSwitches.current },
      });
      finished.current = true;
      resultCache.set(attemptId, result);
      go(`#/result/${attemptId}`);
    } catch (err) {
      setSubmitting(false);
      setSubmitError(
        (err instanceof Error ? err.message : 'জমা দেওয়া যায়নি।') +
          (auto ? ' আপনার সংরক্ষিত উত্তর সার্ভারে আছে; ইন্টারনেট ফিরলে আবার চেষ্টা করুন।' : '')
      );
    }
  }, [attemptId]);

  // Countdown, synced to server time
  useEffect(() => {
    if (!attempt) return;
    const tick = () => {
      const ms = Date.parse(attempt.deadlineAt) - (Date.now() + offset.current);
      setLeft(ms);
      if (ms <= 0 && !finished.current) {
        window.clearInterval(id);
        submit(true);
      }
    };
    const id = window.setInterval(tick, 1000);
    tick();
    return () => window.clearInterval(id);
  }, [attempt, submit]);

  // Count switches away from the quiz (reported to the trainer) and save on the way out
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden' && !finished.current) {
        tabSwitches.current += 1;
        dirtyRef.current = true;
        save();
      }
    };
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!finished.current) e.preventDefault();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('beforeunload', onBeforeUnload);
      window.clearTimeout(saveTimer.current);
    };
  }, [save]);

  const choose = useCallback((questionId: number, option: number) => {
    const next = { ...answersRef.current, [questionId]: option };
    answersRef.current = next;
    setAnswers(next);
    dirtyRef.current = true;
    window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(save, SAVE_DELAY_MS);
  }, [save]);

  // Keyboard: 1–4 (or ১–৪) picks an option, ← → moves between questions
  useEffect(() => {
    if (!attempt) return;
    const onKey = (e: KeyboardEvent) => {
      if (confirming || submitting || e.altKey || e.ctrlKey || e.metaKey) return;
      const digit = '১২৩৪'.indexOf(e.key) >= 0 ? '১২৩৪'.indexOf(e.key) : ['1', '2', '3', '4'].indexOf(e.key);
      const q = attempt.questions[index];
      if (digit >= 0 && digit < q.options.length) {
        e.preventDefault();
        choose(q.id, digit);
      } else if (e.key === 'ArrowRight' && index < attempt.questions.length - 1) {
        setIndex(index + 1);
      } else if (e.key === 'ArrowLeft' && index > 0) {
        setIndex(index - 1);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [attempt, index, confirming, submitting, choose]);

  if (loadError) {
    return (
      <div className="surface-card mx-auto max-w-xl p-8 text-center">
        <p className="text-ink/80">{loadError}</p>
        <a href="#/" className="brand-button-secondary mt-5">ড্যাশবোর্ডে ফিরে যান</a>
      </div>
    );
  }
  if (!attempt) return <Spinner />;

  const info = findModule(me, attempt.moduleId);
  const total = attempt.questions.length;
  const q = attempt.questions[index];
  const answered = attempt.questions.filter((x) => answers[x.id] !== undefined).length;
  const lowTime = left !== null && left < 60_000;
  const title = attempt.kind === 'final' ? 'ফাইনাল পরীক্ষা' : 'দৈনিক কুইজ';
  const saveLabel =
    saveState === 'saving' ? 'সংরক্ষণ হচ্ছে…' : saveState === 'saved' ? 'সব উত্তর সংরক্ষিত' : saveState === 'offline' ? 'সংযোগ নেই' : '';

  const timerPill = (big = false) => (
    <div
      className={`flex items-center justify-center gap-2 rounded-full font-bold tabular-nums ${big ? 'px-6 py-3 text-3xl' : 'px-4 py-2'} ${lowTime ? 'animate-pulse bg-red-600 text-white' : 'bg-shonar text-white'}`}
      role="timer"
      aria-live={lowTime ? 'assertive' : 'off'}
    >
      <Timer className={big ? 'h-7 w-7' : 'h-4 w-4'} aria-hidden="true" />
      {left === null ? '—' : formatLeft(left)}
    </div>
  );

  const navigator = (
    <div className="grid grid-cols-5 gap-2 sm:grid-cols-8 lg:grid-cols-5">
      {attempt.questions.map((x, i) => {
        const done = answers[x.id] !== undefined;
        return (
          <button
            key={x.id}
            type="button"
            onClick={() => setIndex(i)}
            aria-label={`প্রশ্ন ${bn(i + 1)}${done ? ' (উত্তর দেওয়া)' : ''}`}
            aria-current={i === index ? 'true' : undefined}
            className={`aspect-square rounded-xl text-sm font-bold transition-colors ${i === index ? 'ring-2 ring-sunrise ring-offset-2' : ''} ${done ? 'bg-shonar text-white' : 'bg-ink/5 text-ink/70 hover:bg-ink/10'}`}
          >
            {bn(i + 1)}
          </button>
        );
      })}
    </div>
  );

  return (
    <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_360px] lg:items-start lg:gap-8 xl:grid-cols-[minmax(0,1fr)_400px]">
      {/* Phone/tablet: sticky timer bar */}
      <div className="sticky top-14 z-20 -mx-4 mb-4 border-b border-ink/10 bg-cream/95 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6 lg:hidden">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold">
              {info ? `দিন ${bn(info.module.day)} · ` : ''}{title}
            </p>
            <p className="text-xs text-ink/60">উত্তর {bn(answered)}/{bn(total)}{saveLabel && ` · ${saveLabel}`}</p>
          </div>
          {timerPill()}
        </div>
        <ProgressBar value={answered} max={total} className="mt-2 h-1.5" />
      </div>

      <div className="space-y-5">
        {saveState === 'offline' && (
          <p className="flex items-center gap-2 rounded-2xl bg-amber-100 px-4 py-3 text-sm text-amber-900" role="status">
            <CloudOff className="h-5 w-5 shrink-0" aria-hidden="true" />
            ইন্টারনেট সংযোগ নেই — উত্তর এই ডিভাইসে আছে, সংযোগ ফিরলে স্বয়ংক্রিয়ভাবে সংরক্ষণ হবে।
          </p>
        )}

        {/* Question */}
        <section className="surface-card p-5 sm:p-8 lg:p-10" aria-labelledby={`q-${q.id}`}>
          <div className="flex items-center justify-between gap-3">
            <p className="pill bg-mint text-sm text-shonar">প্রশ্ন {bn(index + 1)} / {bn(total)}</p>
            <p className="text-sm text-ink/50">১ নম্বর</p>
          </div>
          <h2 id={`q-${q.id}`} className="mt-4 text-xl font-bold leading-relaxed sm:text-2xl">{q.prompt}</h2>
          <div className="mt-6 grid gap-3 xl:grid-cols-2" role="radiogroup" aria-labelledby={`q-${q.id}`}>
            {q.options.map((opt, i) => {
              const selected = answers[q.id] === i;
              return (
                <button
                  key={i}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => choose(q.id, i)}
                  className={`flex w-full items-center gap-4 rounded-2xl border-2 px-4 py-4 text-left text-base transition-all sm:text-lg ${selected ? 'border-shonar bg-mint shadow-sm' : 'border-ink/10 bg-white hover:border-shonar/50 hover:bg-cream'}`}
                >
                  <span className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-lg font-bold ${selected ? 'bg-shonar text-white' : 'bg-ink/5 text-ink/70'}`}>
                    {LETTERS[i]}
                  </span>
                  <span className="flex-1 font-medium">{opt}</span>
                  {selected && <CheckCircle2 className="h-6 w-6 shrink-0 text-shonar" aria-hidden="true" />}
                </button>
              );
            })}
          </div>
        </section>

        {/* Previous / next */}
        <div className="flex items-center justify-between gap-3">
          <button type="button" className="brand-button-secondary px-5 py-3" onClick={() => setIndex((i) => i - 1)} disabled={index === 0}>
            <ChevronLeft className="h-5 w-5" aria-hidden="true" />
            আগের
          </button>
          <p className="hidden items-center gap-2 text-sm text-ink/50 md:flex">
            <Keyboard className="h-4 w-4" aria-hidden="true" />
            কীবোর্ড: ১–৪ উত্তর, ← → প্রশ্ন বদল
          </p>
          {index < total - 1 ? (
            <button type="button" className="brand-button-green px-5 py-3" onClick={() => setIndex((i) => i + 1)}>
              পরের
              <ChevronRight className="h-5 w-5" aria-hidden="true" />
            </button>
          ) : (
            <button type="button" className="brand-button-primary px-5 py-3" onClick={() => setConfirming(true)}>
              <Send className="h-5 w-5" aria-hidden="true" />
              জমা দিন
            </button>
          )}
        </div>

        {/* Phone/tablet: question list */}
        <nav aria-label="প্রশ্নের তালিকা" className="surface-card p-5 lg:hidden">
          <p className="mb-3 text-sm text-ink/70">যেকোনো প্রশ্নে যেতে নম্বরে চাপুন</p>
          {navigator}
          <button type="button" className="brand-button-primary mt-5 w-full" onClick={() => setConfirming(true)}>
            <Send className="h-5 w-5" aria-hidden="true" />
            পরীক্ষা জমা দিন
          </button>
        </nav>
      </div>

      {/* Desktop: side panel */}
      <aside className="sticky top-24 hidden space-y-5 lg:block" aria-label="পরীক্ষার তথ্য">
        <div className="surface-card p-6">
          <div className="flex items-center gap-3">
            <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-shonar text-white">
              <DayIcon day={info?.module.day ?? 0} />
            </span>
            <div className="min-w-0">
              <p className="text-sm text-ink/60">{info ? `দিন ${bn(info.module.day)}` : ''}</p>
              <p className="truncate font-bold">{title}</p>
            </div>
          </div>
          <div className="mt-5 flex justify-center">{timerPill(true)}</div>
          <p className="mt-2 text-center text-xs text-ink/60">বাকি সময়</p>
          <div className="mt-5">
            <div className="mb-1.5 flex justify-between text-sm">
              <span className="text-ink/70">উত্তর দেওয়া</span>
              <span className="font-semibold">{bn(answered)}/{bn(total)}</span>
            </div>
            <ProgressBar value={answered} max={total} />
            <p className="mt-2 h-4 text-xs text-ink/50">{saveLabel}</p>
          </div>
        </div>

        <nav aria-label="প্রশ্নের তালিকা" className="surface-card p-6">
          <p className="mb-4 text-sm font-semibold">প্রশ্নের তালিকা</p>
          {navigator}
          <div className="mt-4 flex gap-4 text-xs text-ink/60">
            <span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded bg-shonar" aria-hidden="true" /> উত্তর দেওয়া</span>
            <span className="flex items-center gap-1.5"><span className="h-3 w-3 rounded bg-ink/10" aria-hidden="true" /> বাকি</span>
          </div>
          <button type="button" className="brand-button-primary mt-5 w-full" onClick={() => setConfirming(true)}>
            <Send className="h-5 w-5" aria-hidden="true" />
            পরীক্ষা জমা দিন
          </button>
        </nav>
      </aside>

      {(confirming || submitting || submitError) && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-ink/50 p-4 sm:items-center" role="dialog" aria-modal="true" aria-labelledby="submit-title">
          <div className="w-full max-w-md rounded-[2rem] bg-white p-6 shadow-2xl sm:p-8">
            <h2 id="submit-title" className="text-xl font-bold">{submitting ? 'জমা হচ্ছে…' : 'পরীক্ষা জমা দেবেন?'}</h2>
            {!submitting && (
              <>
                <div className="mt-4 grid grid-cols-2 gap-3 text-center">
                  <div className="rounded-2xl bg-mint p-3">
                    <p className="text-2xl font-bold text-shonar">{bn(answered)}</p>
                    <p className="text-xs text-ink/70">উত্তর দেওয়া</p>
                  </div>
                  <div className={`rounded-2xl p-3 ${answered < total ? 'bg-amber-50' : 'bg-ink/5'}`}>
                    <p className={`text-2xl font-bold ${answered < total ? 'text-amber-700' : 'text-ink/50'}`}>{bn(total - answered)}</p>
                    <p className="text-xs text-ink/70">বাকি</p>
                  </div>
                </div>
                <p className="mt-4 text-ink/80">জমা দেওয়ার পর আর পরিবর্তন করা যাবে না।</p>
              </>
            )}
            {submitError && <p role="alert" className="mt-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">{submitError}</p>}
            <div className="mt-6 flex gap-3">
              {!submitting && (
                <button type="button" className="brand-button-secondary flex-1 px-4" onClick={() => { setConfirming(false); setSubmitError(''); }}>
                  ফিরে যান
                </button>
              )}
              <button type="button" className="brand-button-green flex-1 px-4" onClick={() => submit(false)} disabled={submitting}>
                {submitting && <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />}
                {submitError ? 'আবার চেষ্টা' : 'জমা দিন'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
