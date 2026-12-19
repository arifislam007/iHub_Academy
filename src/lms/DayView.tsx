import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft, BookOpenCheck, Check, CheckCircle2, ChevronLeft, ChevronRight, ClipboardList, Expand, FlaskConical,
  Download, FolderDown, HelpCircle, Home, Keyboard, Lightbulb, Lock, Minimize, Presentation, PlayCircle, RotateCw, Target,
} from 'lucide-react';
import { api, ApiError, bn, bnDateTime, resourceUrl, slideUrl, type DayDetail, type Me } from './api';
import { StartDialog } from './Dashboard';
import { DayIcon, pct, ProgressBar, Spinner } from './ui';
import { thumbUrl, VIDEO_KINDS, YouTubePlayer } from './youtube';

type Tab = 'slides' | 'videos' | 'guide' | 'practice' | 'files' | 'quiz';

export function DayView({ moduleId, me }: { moduleId: number; me: Me }) {
  const enrollment = me.enrollments.find((e) => e.modules.some((m) => m.id === moduleId));
  const [day, setDay] = useState<DayDetail | null>(null);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<Tab>('slides');
  const [toast, setToast] = useState('');
  const [startOpen, setStartOpen] = useState(false);

  const load = useCallback(async () => {
    if (!enrollment) {
      setError('দিনটি পাওয়া যায়নি।');
      return;
    }
    try {
      const d = await api<DayDetail>(`/enrollments/${enrollment.enrollmentId}/modules/${moduleId}`);
      setDay(d);
      setTab((t) => (t === 'slides' && !d.slides ? (d.videoList?.length ? 'videos' : 'guide') : t));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'লোড করা যায়নি।');
    }
  }, [enrollment, moduleId]);

  useEffect(() => {
    load();
  }, [load]);

  // Optimistic tick: update now, roll back if the server refuses
  const tick = useCallback(async (key: string, value: string | null) => {
    if (!day) return;
    const before = day.ticks;
    const nextTicks = { ...before };
    if (value === null) delete nextTicks[key];
    else nextTicks[key] = value;
    const countable = (t: Record<string, string>) => Object.keys(t).filter((k) => !k.startsWith('self')).length;
    setDay({ ...day, ticks: nextTicks, progress: { ...day.progress, done: countable(nextTicks) } });
    try {
      const r = await api<{ done: number; total: number }>(`/enrollments/${day.enrollmentId}/modules/${day.id}/progress`, {
        method: 'PUT',
        body: { key, value },
      });
      setDay((d) => (d ? { ...d, progress: r } : d));
    } catch (err) {
      setDay((d) => (d ? { ...d, ticks: before, progress: { ...d.progress, done: countable(before) } } : d));
      setToast(err instanceof ApiError ? err.message : 'সংরক্ষণ করা যায়নি। আবার চেষ্টা করুন।');
      window.setTimeout(() => setToast(''), 4000);
    }
  }, [day]);

  if (error) {
    return (
      <div className="surface-card mx-auto max-w-xl p-8 text-center">
        <Lock className="mx-auto h-10 w-10 text-ink/40" aria-hidden="true" />
        <p className="mt-3 text-ink/80">{error}</p>
        <a href="#/" className="brand-button-secondary mt-5">ড্যাশবোর্ডে ফিরে যান</a>
      </div>
    );
  }
  if (!day) return <Spinner />;

  const tabs: { id: Tab; label: string; icon: JSX.Element; hidden?: boolean; badge?: string }[] = [
    { id: 'slides', label: 'স্লাইড', icon: <Presentation className="h-5 w-5" />, hidden: !day.slides, badge: day.ticks.slides ? '✓' : bn(day.slides) },
    {
      id: 'videos', label: 'ভিডিও', icon: <PlayCircle className="h-5 w-5" />, hidden: !day.videoList?.length,
      badge: day.videoList?.length ? (day.videoList.every((v) => day.ticks[`video${v.id}`]) ? '✓' : bn(day.videoList.length)) : undefined,
    },
    { id: 'guide', label: 'গাইডেড ল্যাব', icon: <FlaskConical className="h-5 w-5" />, hidden: !day.guide },
    { id: 'practice', label: 'অনুশীলন', icon: <ClipboardList className="h-5 w-5" />, hidden: !day.practice },
    { id: 'files', label: 'ফাইল', icon: <FolderDown className="h-5 w-5" />, hidden: !day.resources?.length, badge: day.resources?.length ? bn(day.resources.length) : undefined },
    { id: 'quiz', label: day.quiz.kind === 'final' ? 'ফাইনাল' : 'কুইজ', icon: <BookOpenCheck className="h-5 w-5" />, hidden: day.quiz.kind === 'none', badge: day.quiz.state === 'submitted' ? '✓' : undefined },
  ];
  const progressPct = pct(day.progress.done, day.progress.total);
  // Show the first available section when the picked one does not exist for this day
  const visibleTabs = tabs.filter((t) => !t.hidden);
  const current = visibleTabs.some((t) => t.id === tab) ? tab : visibleTabs[0]?.id;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-5 rounded-[2rem] bg-white p-5 ring-1 ring-ink/10 sm:p-6 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex min-w-0 items-start gap-4">
          <a href="#/" className="mt-1 hidden h-10 w-10 shrink-0 items-center justify-center rounded-full bg-ink/5 hover:bg-mint sm:flex" aria-label="ড্যাশবোর্ড">
            <ArrowLeft className="h-5 w-5" aria-hidden="true" />
          </a>
          <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-shonar text-white">
            <DayIcon day={day.day} className="h-7 w-7" />
          </span>
          <div className="min-w-0">
            <p className="text-sm font-bold text-shonar">দিন {bn(day.day)}{day.quiz.kind === 'final' ? ' · ফাইনাল' : ''}</p>
            <h1 className="text-xl font-bold leading-snug sm:text-2xl">{day.titleBn}</h1>
            {!!day.topics?.length && (
              <p className="mt-2 flex flex-wrap gap-1.5" aria-label="বিষয়">
                {day.topics.map((t) => <span key={t} className="rounded-full bg-mint px-2.5 py-0.5 text-xs font-semibold text-shonar">{t}</span>)}
              </p>
            )}
            <p className="text-sm text-ink/60">{day.titleEn}</p>
          </div>
        </div>
        <div className="w-full shrink-0 lg:w-72">
          <div className="mb-1.5 flex justify-between text-sm">
            <span className="text-ink/70">আজকের অগ্রগতি</span>
            <span className="font-bold text-shonar">{bn(progressPct)}%</span>
          </div>
          <ProgressBar value={day.progress.done} max={day.progress.total} />
          <p className="mt-1.5 text-xs text-ink/50">{bn(day.progress.done)}/{bn(day.progress.total)}টি কাজ সম্পন্ন</p>
        </div>
      </div>

      {/* Tabs */}
      {!visibleTabs.length && (
        <div className="surface-card p-8 text-center text-ink/70">
          <BookOpenCheck className="mx-auto h-10 w-10 text-ink/30" aria-hidden="true" />
          <p className="mt-3">এই দিনের ক্লাসের উপকরণ এখনো যোগ করা হয়নি। ট্রেইনার যোগ করলে এখানে দেখা যাবে।</p>
        </div>
      )}
      <div className={`sticky top-14 z-20 ${visibleTabs.length ? '' : 'hidden'} -mx-4 bg-cream/95 px-4 py-2 backdrop-blur sm:-mx-6 sm:px-6 lg:static lg:mx-0 lg:bg-transparent lg:p-0`}>
        <div className="flex gap-2 overflow-x-auto rounded-2xl bg-white p-1.5 ring-1 ring-ink/10" role="tablist" aria-label="আজকের ক্লাস">
          {visibleTabs.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={current === t.id}
              onClick={() => setTab(t.id)}
              className={`flex flex-1 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-xl px-4 py-2.5 font-semibold transition-colors ${current === t.id ? 'bg-shonar text-white shadow' : 'text-ink/70 hover:bg-mint'}`}
            >
              {t.icon}
              {t.label}
              {t.badge && <span className={`rounded-full px-2 text-xs ${current === t.id ? 'bg-white/20' : 'bg-mint text-shonar'}`}>{t.badge}</span>}
            </button>
          ))}
        </div>
      </div>

      {current === 'slides' && day.slides > 0 && (
        <SlideViewer
          total={day.slides}
          url={(i) => `${slideUrl(day.enrollmentId, day.id, i)}?v=${day.slidesVersion}`}
          done={Boolean(day.ticks.slides)}
          onFinished={() => !day.ticks.slides && tick('slides', 'done')}
        />
      )}
      {current === 'videos' && day.videoList?.length > 0 && <VideoPanel day={day} onTick={tick} />}
      {current === 'guide' && day.guide && <GuidePanel guide={day.guide} ticks={day.ticks} onTick={tick} />}
      {current === 'practice' && day.practice && <PracticePanel practice={day.practice} ticks={day.ticks} onTick={tick} />}
      {current === 'files' && <FilesPanel day={day} />}
      {current === 'quiz' && <QuizPanel day={day} onStart={() => setStartOpen(true)} />}

      {startOpen && <StartDialog enrollmentId={day.enrollmentId} module={day} onClose={() => setStartOpen(false)} onFailed={load} />}

      {toast && (
        <div role="alert" className="fixed inset-x-4 bottom-24 z-50 mx-auto max-w-md rounded-2xl bg-ink px-5 py-3 text-center text-white shadow-xl lg:bottom-8">
          {toast}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- slides

/** Slide viewer used by the student day page and the staff portal (read-only there). */
export function SlideViewer({ total, url, done = false, onFinished }: {
  total: number;
  url: (n: number) => string;
  done?: boolean;
  onFinished?: () => void;
}) {
  const [n, setN] = useState(1);
  const [loaded, setLoaded] = useState(false);
  const [full, setFull] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const thumbs = useRef<HTMLDivElement>(null);

  const go = useCallback((i: number) => setN(Math.min(Math.max(i, 1), total)), [total]);

  useEffect(() => {
    setLoaded(false);
    if (n === total) onFinished?.();
    // Preload the next slide
    if (n < total) new Image().src = url(n + 1);
    thumbs.current?.querySelector(`[data-n="${n}"]`)?.scrollIntoView({ block: 'nearest', inline: 'center', behavior: 'smooth' });
  }, [n]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === 'ArrowRight' || e.key === 'PageDown' || e.key === ' ') { e.preventDefault(); go(n + 1); }
      if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); go(n - 1); }
    };
    const onFs = () => setFull(Boolean(document.fullscreenElement));
    window.addEventListener('keydown', onKey);
    document.addEventListener('fullscreenchange', onFs);
    return () => {
      window.removeEventListener('keydown', onKey);
      document.removeEventListener('fullscreenchange', onFs);
    };
  }, [n, go]);

  // Swipe on phones
  const touchX = useRef<number | null>(null);

  const toggleFull = () => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else box.current?.requestFullscreen?.().catch(() => {});
  };

  return (
    <section className="space-y-4" aria-label="স্লাইড">
      <div
        ref={box}
        className={`relative overflow-hidden bg-ink ${full ? 'flex h-full w-full items-center justify-center' : 'rounded-[1.5rem] shadow-[0_24px_60px_-28px_rgba(14,42,34,0.6)]'}`}
        onTouchStart={(e) => { touchX.current = e.touches[0].clientX; }}
        onTouchEnd={(e) => {
          if (touchX.current === null) return;
          const dx = e.changedTouches[0].clientX - touchX.current;
          if (Math.abs(dx) > 40) go(n + (dx < 0 ? 1 : -1));
          touchX.current = null;
        }}
      >
        <div className={`relative w-full ${full ? 'max-h-full' : ''}`} style={{ aspectRatio: '16 / 9' }}>
          {!loaded && <div className="absolute inset-0 animate-pulse bg-white/10" aria-hidden="true" />}
          <img
            key={n}
            src={url(n)}
            alt={`স্লাইড ${bn(n)} / ${bn(total)}`}
            className="absolute inset-0 h-full w-full select-none object-contain"
            onLoad={() => setLoaded(true)}
            draggable={false}
          />
        </div>
        <button type="button" onClick={() => go(n - 1)} disabled={n === 1} className="absolute left-2 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-white/90 text-ink shadow-lg disabled:opacity-0 sm:left-4 sm:h-12 sm:w-12" aria-label="আগের স্লাইড">
          <ChevronLeft className="h-6 w-6" aria-hidden="true" />
        </button>
        <button type="button" onClick={() => go(n + 1)} disabled={n === total} className="absolute right-2 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-full bg-white/90 text-ink shadow-lg disabled:opacity-0 sm:right-4 sm:h-12 sm:w-12" aria-label="পরের স্লাইড">
          <ChevronRight className="h-6 w-6" aria-hidden="true" />
        </button>
        <div className="absolute bottom-3 left-1/2 flex -translate-x-1/2 items-center gap-3 rounded-full bg-ink/75 px-4 py-1.5 text-sm font-semibold text-white">
          {bn(n)} / {bn(total)}
        </div>
        <button type="button" onClick={toggleFull} className="absolute right-3 top-3 hidden h-10 w-10 items-center justify-center rounded-full bg-ink/60 text-white hover:bg-ink sm:flex" aria-label={full ? 'ফুল স্ক্রিন বন্ধ' : 'ফুল স্ক্রিন'}>
          {full ? <Minimize className="h-5 w-5" aria-hidden="true" /> : <Expand className="h-5 w-5" aria-hidden="true" />}
        </button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <ProgressBar value={n} max={total} className="h-1.5 min-w-[120px] flex-1" />
        {onFinished && (done ? (
          <span className="pill bg-mint text-shonar"><CheckCircle2 className="h-4 w-4" aria-hidden="true" /> সব স্লাইড দেখা হয়েছে</span>
        ) : (
          <span className="text-sm text-ink/60">শেষ স্লাইড পর্যন্ত দেখলে সম্পন্ন হবে</span>
        ))}
        <span className="hidden items-center gap-1.5 text-sm text-ink/50 md:flex">
          <Keyboard className="h-4 w-4" aria-hidden="true" /> ← → দিয়ে স্লাইড বদলান
        </span>
      </div>

      <div ref={thumbs} className="flex gap-3 overflow-x-auto pb-2" aria-label="সব স্লাইড">
        {Array.from({ length: total }, (_, i) => i + 1).map((i) => (
          <button
            key={i}
            type="button"
            data-n={i}
            onClick={() => go(i)}
            aria-label={`স্লাইড ${bn(i)}`}
            aria-current={i === n ? 'true' : undefined}
            className={`relative w-32 shrink-0 overflow-hidden rounded-xl bg-ink/10 ring-2 transition sm:w-40 ${i === n ? 'ring-sunrise' : 'ring-transparent hover:ring-shonar/40'}`}
            style={{ aspectRatio: '16 / 9' }}
          >
            <img src={url(i)} alt="" loading="lazy" className="h-full w-full object-cover" draggable={false} />
            <span className="absolute bottom-1 left-1 rounded bg-ink/70 px-1.5 text-xs text-white">{bn(i)}</span>
          </button>
        ))}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------- guided lab

function TickBox({ checked, onClick, label, big = false }: { checked: boolean; onClick: () => void; label: string; big?: boolean }) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      aria-label={label}
      onClick={onClick}
      className={`flex shrink-0 items-center justify-center rounded-xl border-2 transition-colors ${big ? 'h-10 w-10' : 'h-8 w-8'} ${checked ? 'border-shonar bg-shonar text-white' : 'border-ink/20 bg-white hover:border-shonar'}`}
    >
      {checked && <Check className={big ? 'h-6 w-6' : 'h-5 w-5'} strokeWidth={3} aria-hidden="true" />}
    </button>
  );
}

type Guide = NonNullable<DayDetail['guide']>;
type Practice = NonNullable<DayDetail['practice']>;
type TickFn = (key: string, value: string | null) => void;

/** Guided lab steps. Without onTick (staff portal) the steps are shown without tick boxes. */
export function GuidePanel({ guide: g, ticks = {}, onTick }: { guide: Guide; ticks?: Record<string, string>; onTick?: TickFn }) {
  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px] xl:items-start">
      <div className="space-y-6">
        {g.labs.map((lab, li) => {
          const keys = lab.steps.map((_, si) => `lab${li + 1}.${si + 1}`);
          const done = keys.filter((k) => ticks[k]).length;
          return (
            <section key={lab.title} className="surface-card overflow-hidden">
              <div className="flex flex-col gap-3 border-b border-ink/10 bg-mint/60 p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
                <div>
                  <h2 className="text-lg font-bold sm:text-xl">{lab.title}</h2>
                  {lab.goal && <p className="mt-1 flex items-start gap-1.5 text-sm text-ink/70"><Target className="mt-0.5 h-4 w-4 shrink-0 text-shonar" aria-hidden="true" />{lab.goal}</p>}
                </div>
                <span className={`pill shrink-0 ${onTick && done === keys.length ? 'bg-shonar text-white' : 'bg-white text-shonar'}`}>
                  {onTick ? `${bn(done)}/${bn(keys.length)} ধাপ` : `${bn(keys.length)} ধাপ`}
                </span>
              </div>

              <div className="hidden grid-cols-[3rem_minmax(0,1fr)_minmax(0,1fr)] gap-4 px-6 pt-4 text-xs font-semibold uppercase text-ink/50 md:grid">
                <span>ধাপ</span><span>কী করবেন</span><span>কী দেখবেন (ফলাফল)</span>
              </div>
              <ol className="divide-y divide-ink/5">
                {lab.steps.map((s, si) => {
                  const key = keys[si];
                  const checked = Boolean(ticks[key]);
                  return (
                    <li key={key} className={`grid grid-cols-[3rem_minmax(0,1fr)] gap-x-4 gap-y-1 px-5 py-4 sm:px-6 md:grid-cols-[3rem_minmax(0,1fr)_minmax(0,1fr)] ${checked ? 'bg-mint/30' : ''}`}>
                      <div className="row-span-2 flex flex-col items-center gap-1 md:row-span-1">
                        {onTick ? (
                          <>
                            <TickBox checked={checked} onClick={() => onTick(key, checked ? null : 'done')} label={`ধাপ ${bn(si + 1)} সম্পন্ন`} />
                            <span className="text-xs text-ink/50">{bn(si + 1)}</span>
                          </>
                        ) : (
                          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-mint text-sm font-bold text-shonar">{bn(si + 1)}</span>
                        )}
                      </div>
                      <p className={`font-medium ${checked ? 'text-ink/60 line-through decoration-shonar/40' : ''}`}>{s.do}</p>
                      <p className="flex items-start gap-1.5 text-sm text-ink/60">
                        <ChevronRight className="mt-0.5 h-4 w-4 shrink-0 text-shonar md:hidden" aria-hidden="true" />
                        {s.expect}
                      </p>
                    </li>
                  );
                })}
              </ol>

              {lab.problems.length > 0 && (
                <details className="group border-t border-ink/10">
                  <summary className="flex cursor-pointer list-none items-center gap-2 px-6 py-4 font-semibold text-shonar">
                    <HelpCircle className="h-5 w-5" aria-hidden="true" />
                    সমস্যা হলে? ({bn(lab.problems.length)})
                    <ChevronRight className="ml-auto h-5 w-5 transition-transform group-open:rotate-90" aria-hidden="true" />
                  </summary>
                  <ul className="grid gap-3 px-6 pb-5 md:grid-cols-2">
                    {lab.problems.map((p) => (
                      <li key={p.problem} className="rounded-2xl bg-cream p-4 text-sm">
                        <p className="font-semibold text-red-800">{p.problem}</p>
                        <p className="mt-1 text-ink/80">{p.fix}</p>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </section>
          );
        })}
      </div>

      <aside className="space-y-6 xl:sticky xl:top-8">
        {g.goals.length > 0 && (
          <section className="surface-card p-6">
            <h2 className="flex items-center gap-2 font-bold"><Target className="h-5 w-5 text-shonar" aria-hidden="true" /> আজকের লক্ষ্য</h2>
            <ul className="mt-4 space-y-3 text-sm">
              {g.goals.map((goal) => (
                <li key={goal} className="flex gap-2.5"><CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-shonar" aria-hidden="true" />{goal}</li>
              ))}
            </ul>
          </section>
        )}
        {g.shortcuts.length > 0 && (
          <section className="surface-card p-6">
            <h2 className="flex items-center gap-2 font-bold"><Keyboard className="h-5 w-5 text-shonar" aria-hidden="true" /> দরকারি শর্টকাট</h2>
            <ul className="mt-4 space-y-2.5 text-sm">
              {g.shortcuts.map((s) => (
                <li key={s.keys} className="flex items-center justify-between gap-3">
                  <kbd className="rounded-lg border border-ink/15 bg-cream px-2 py-1 font-mono text-xs font-semibold shadow-[0_2px_0_rgba(14,42,34,0.12)]">{s.keys}</kbd>
                  <span className="text-right text-ink/70">{s.action}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
        {g.intro && (
          <p className="flex gap-2.5 rounded-3xl bg-mint p-5 text-sm text-ink/80">
            <Lightbulb className="mt-0.5 h-5 w-5 shrink-0 text-shonar" aria-hidden="true" />
            {g.intro.replace(/^কীভাবে ব্যবহার করবেন:\s*/, '')}
          </p>
        )}
      </aside>
    </div>
  );
}

// ---------------------------------------------------------------- practice

/** Practice tasks, record tables, self-check and homework. Read-only without onTick. */
export function PracticePanel({ practice: p, ticks = {}, onTick }: { practice: Practice; ticks?: Record<string, string>; onTick?: TickFn }) {
  return (
    <div className="space-y-6">
      {p.instructions && (
        <p className="flex gap-2.5 rounded-3xl bg-mint p-5 text-sm text-ink/80">
          <Lightbulb className="mt-0.5 h-5 w-5 shrink-0 text-shonar" aria-hidden="true" />
          {p.instructions.replace(/^নির্দেশনা:\s*/, '')}
        </p>
      )}

      <div className="grid gap-5 lg:grid-cols-2">
        {p.tasks.map((t, ti) => {
          const key = `task${ti + 1}`;
          const checked = Boolean(ticks[key]);
          let step = 0;
          return (
            <section key={t.title} className={`flex flex-col rounded-3xl border-2 bg-white p-5 sm:p-6 ${checked ? 'border-shonar/40' : 'border-ink/10'}`}>
              <h2 className="text-lg font-bold">{t.title}</h2>
              <div className="mt-4 flex-1 space-y-3">
                {t.items.map((it, i) =>
                  it.type === 'step' ? (
                    <p key={i} className="flex gap-3">
                      <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-mint text-sm font-bold text-shonar">{bn(++step)}</span>
                      <span className="pt-0.5">{it.text}</span>
                    </p>
                  ) : (
                    <p key={i} className="ml-10 rounded-2xl border-l-4 border-sunrise bg-cream px-4 py-3 text-sm leading-relaxed">{it.text}</p>
                  )
                )}
              </div>
              {!onTick ? (
                <p className="mt-5 rounded-2xl bg-ink/5 px-4 py-3 text-sm">
                  <span className="block text-xs text-ink/60">কাজ শেষের শর্ত</span>
                  <span className="font-semibold">{t.done || 'কাজ শেষ'}</span>
                </p>
              ) : (
              <button
                type="button"
                role="checkbox"
                aria-checked={checked}
                onClick={() => onTick(key, checked ? null : 'done')}
                className={`mt-5 flex items-center gap-3 rounded-2xl px-4 py-3 text-left font-semibold transition-colors ${checked ? 'bg-shonar text-white' : 'bg-ink/5 hover:bg-mint'}`}
              >
                <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border-2 ${checked ? 'border-white bg-white text-shonar' : 'border-ink/25 bg-white'}`}>
                  {checked && <Check className="h-5 w-5" strokeWidth={3} aria-hidden="true" />}
                </span>
                <span>
                  <span className="block text-xs font-normal opacity-80">কাজ শেষ হলে টিক দিন</span>
                  {t.done || 'কাজ শেষ'}
                </span>
              </button>
              )}
            </section>
          );
        })}
      </div>

      {p.extras.map((x) => (
        <section key={x.title} className="surface-card overflow-hidden">
          <div className="border-b border-ink/10 p-5">
            <h2 className="font-bold">{x.title}</h2>
            <p className="text-sm text-ink/60">খাতায় বা টাস্ক শিটে পূরণ করুন</p>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-mint text-left">
                <tr>{x.rows[0].map((h, i) => <th key={i} className="px-4 py-2.5 font-semibold">{h}</th>)}</tr>
              </thead>
              <tbody>
                {x.rows.slice(1).map((r, ri) => (
                  <tr key={ri} className="border-t border-ink/5">
                    {r.map((c, ci) => <td key={ci} className="px-4 py-2.5 text-ink/70">{c || <span className="text-ink/20">…………</span>}</td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {x.note && <p className="border-t border-ink/10 px-5 py-3 text-sm text-ink/70">{x.note}</p>}
        </section>
      ))}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        {p.selfCheck.length > 0 && (
          <section className="surface-card p-5 sm:p-6">
            <h2 className="font-bold">নিজেকে যাচাই করুন</h2>
            <p className="text-sm text-ink/60">{onTick ? 'সৎভাবে উত্তর দিন — ট্রেইনার দেখে বুঝবেন কোথায় সাহায্য দরকার' : 'শিক্ষার্থীরা প্রতিটির জন্য “হ্যাঁ” বা “আরও অনুশীলন লাগবে” বেছে নেয়'}</p>
            <ul className="mt-4 space-y-3">
              {p.selfCheck.map((s, i) => {
                const key = `self${i + 1}`;
                const v = ticks[key];
                return (
                  <li key={key} className="flex flex-col gap-2 rounded-2xl bg-cream p-3 sm:flex-row sm:items-center sm:justify-between">
                    <span className="text-sm font-medium">{s}</span>
                    {onTick && <span className="flex shrink-0 gap-2" role="radiogroup" aria-label={s}>
                      <button type="button" role="radio" aria-checked={v === 'yes'} onClick={() => onTick(key, v === 'yes' ? null : 'yes')} className={`rounded-full px-4 py-1.5 text-sm font-semibold ${v === 'yes' ? 'bg-shonar text-white' : 'bg-white ring-1 ring-ink/15'}`}>হ্যাঁ</button>
                      <button type="button" role="radio" aria-checked={v === 'more'} onClick={() => onTick(key, v === 'more' ? null : 'more')} className={`rounded-full px-4 py-1.5 text-sm font-semibold ${v === 'more' ? 'bg-sunrise text-ink' : 'bg-white ring-1 ring-ink/15'}`}>আরও অনুশীলন লাগবে</button>
                    </span>}
                  </li>
                );
              })}
            </ul>
          </section>
        )}
        {p.homework && (
          <section className="rounded-3xl border-2 border-dashed border-sunrise bg-sunrise/10 p-5 sm:p-6">
            <h2 className="flex items-center gap-2 font-bold"><Home className="h-5 w-5 text-shonar" aria-hidden="true" /> হোমওয়ার্ক</h2>
            <p className="mt-3 leading-relaxed text-ink/80">{p.homework}</p>
          </section>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- videos

function VideoPanel({ day, onTick }: { day: DayDetail; onTick: (key: string, value: string | null) => void }) {
  const list = day.videoList;
  const watched = (id: number) => Boolean(day.ticks[`video${id}`]);
  const [currentId, setCurrentId] = useState(() => (list.find((v) => !watched(v.id)) ?? list[0]).id);
  const [share, setShare] = useState(0);
  const index = Math.max(0, list.findIndex((v) => v.id === currentId));
  const v = list[index];
  const isWatched = watched(v.id);
  const doneCount = list.filter((x) => watched(x.id)).length;

  const select = (id: number) => {
    setCurrentId(id);
    setShare(0);
  };
  const markWatched = () => {
    if (!watched(v.id)) onTick(`video${v.id}`, 'done');
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px] lg:items-start xl:grid-cols-[minmax(0,1fr)_380px]">
      <section className="space-y-4">
        <YouTubePlayer key={v.youtubeId + v.id} videoId={v.youtubeId} title={v.title} onWatched={markWatched} onProgress={setShare} />
        <div className="rounded-3xl border border-ink/10 bg-white p-5 sm:p-6">
          <div className="flex flex-wrap items-center gap-2">
            <span className="pill bg-mint text-shonar">{VIDEO_KINDS[v.kind]?.bn ?? v.kind}</span>
            <span className="text-sm text-ink/50">ভিডিও {bn(index + 1)}/{bn(list.length)}</span>
          </div>
          <h2 className="mt-2 text-xl font-bold leading-snug">{v.title}</h2>
          {v.description && <p className="mt-2 whitespace-pre-line leading-relaxed text-ink/75">{v.description}</p>}

          <div className="mt-5 flex flex-col gap-3 border-t border-ink/10 pt-4 sm:flex-row sm:items-center sm:justify-between">
            {isWatched ? (
              <span className="pill self-start bg-shonar text-white"><CheckCircle2 className="h-4 w-4" aria-hidden="true" /> দেখা হয়েছে</span>
            ) : (
              <div className="flex flex-wrap items-center gap-3">
                <span className="text-sm text-ink/60">
                  {share > 0 ? `${bn(Math.round(share * 100))}% দেখা হয়েছে — ৮০% দেখলে নিজে থেকেই সম্পন্ন হবে` : '৮০% দেখলে নিজে থেকেই সম্পন্ন হবে'}
                </span>
                <button type="button" className="text-sm font-semibold text-shonar underline" onClick={markWatched}>
                  দেখা শেষ — চিহ্নিত করুন
                </button>
              </div>
            )}
            {index < list.length - 1 && (
              <button type="button" className="brand-button-green px-5 py-2.5 text-sm" onClick={() => select(list[index + 1].id)}>
                পরের ভিডিও <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      </section>

      <aside className="rounded-3xl border border-ink/10 bg-white lg:sticky lg:top-8" aria-label="ভিডিও তালিকা">
        <div className="flex items-center justify-between border-b border-ink/10 px-5 py-4">
          <h3 className="font-bold">আজকের ভিডিও</h3>
          <span className="text-sm text-ink/60">{bn(doneCount)}/{bn(list.length)} দেখা</span>
        </div>
        <ol className="max-h-[70vh] divide-y divide-ink/5 overflow-y-auto">
          {list.map((x, i) => {
            const active = x.id === v.id;
            return (
              <li key={x.id}>
                <button
                  type="button"
                  onClick={() => select(x.id)}
                  aria-current={active ? 'true' : undefined}
                  className={`flex w-full gap-3 p-3 text-left transition-colors ${active ? 'bg-mint' : 'hover:bg-cream'}`}
                >
                  <span className="relative w-32 shrink-0 overflow-hidden rounded-xl bg-ink/10" style={{ aspectRatio: '16 / 9' }}>
                    <img src={thumbUrl(x.youtubeId)} alt="" loading="lazy" className="h-full w-full object-cover" />
                    {watched(x.id) && (
                      <span className="absolute inset-0 flex items-center justify-center bg-shonar/60">
                        <CheckCircle2 className="h-7 w-7 text-white" aria-hidden="true" />
                      </span>
                    )}
                    {active && !watched(x.id) && (
                      <span className="absolute inset-0 flex items-center justify-center bg-ink/40">
                        <PlayCircle className="h-8 w-8 text-white" aria-hidden="true" />
                      </span>
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-xs text-ink/50">{bn(i + 1)} · {VIDEO_KINDS[x.kind]?.bn ?? x.kind}</span>
                    <span className={`line-clamp-2 block text-sm font-semibold ${active ? 'text-shonar' : ''}`}>{x.title}</span>
                    {watched(x.id) && <span className="mt-0.5 block text-xs font-semibold text-shonar">দেখা হয়েছে</span>}
                  </span>
                </button>
              </li>
            );
          })}
        </ol>
      </aside>
    </div>
  );
}

// ---------------------------------------------------------------- files

const fmtSize = (bytes: number) => (bytes >= 1024 * 1024 ? `${bn((bytes / 1024 / 1024).toFixed(1))} MB` : `${bn(Math.max(1, Math.round(bytes / 1024)))} KB`);

function FilesPanel({ day }: { day: DayDetail }) {
  return (
    <section className="space-y-4">
      <p className="rounded-3xl bg-mint p-5 text-sm text-ink/80">ট্রেইনারের দেওয়া ফাইল — নামিয়ে নিয়ে ক্লাসে বা বাসায় ব্যবহার করুন।</p>
      <ul className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
        {day.resources.map((r) => (
          <li key={r.id}>
            <a
              href={resourceUrl(day.enrollmentId, day.id, r.id)}
              className="group flex items-center gap-4 rounded-3xl border border-ink/10 bg-white p-5 transition hover:border-shonar hover:shadow-md"
            >
              <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-mint text-sm font-bold uppercase text-shonar">{r.ext}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold">{r.title}</span>
                <span className="block truncate text-xs text-ink/60">{r.fileName} · {fmtSize(r.size)}</span>
              </span>
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-shonar text-white transition group-hover:scale-105">
                <Download className="h-5 w-5" aria-label="ডাউনলোড" />
              </span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}

// ---------------------------------------------------------------- quiz

function QuizPanel({ day, onStart }: { day: DayDetail; onStart: () => void }) {
  const q = day.quiz;
  const name = q.kind === 'final' ? 'ফাইনাল পরীক্ষা' : 'দৈনিক কুইজ';
  return (
    <section className="surface-card mx-auto max-w-2xl p-6 text-center sm:p-10">
      <span className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-mint text-shonar">
        <BookOpenCheck className="h-8 w-8" aria-hidden="true" />
      </span>
      <h2 className="mt-4 text-2xl font-bold">{name}</h2>
      <p className="mt-1 text-ink/70">{bn(q.questions)}টি MCQ · {bn(q.minutes)} মিনিট · একবারই অংশ নেওয়া যাবে</p>

      <div className="mt-6">
        {q.state === 'open' && (
          <>
            {q.closesAt && <p className="mb-4 text-sm text-ink/60">শেষ সময়: {bnDateTime(q.closesAt)}</p>}
            <button type="button" className="brand-button-primary px-8 text-lg" onClick={onStart}>
              <PlayCircle className="h-5 w-5" aria-hidden="true" /> {name} শুরু করুন
            </button>
          </>
        )}
        {q.state === 'in_progress' && (
          <a className="brand-button-primary px-8 text-lg" href={`#/quiz/${q.attemptId}`}>
            <RotateCw className="h-5 w-5" aria-hidden="true" /> চালিয়ে যান
          </a>
        )}
        {q.state === 'submitted' && (
          <>
            <p className="text-5xl font-bold text-shonar">{bn(q.score ?? 0)}<span className="text-2xl text-ink/40">/{bn(q.maxScore)}</span></p>
            <a className="brand-button-green mt-5 px-8" href={`#/result/${q.attemptId}`}>ফলাফল ও উত্তরপত্র দেখুন</a>
          </>
        )}
        {q.state === 'not_open' && (
          <p className="rounded-2xl bg-cream p-4 text-ink/70">
            {q.opensAt ? `শুরু হবে: ${bnDateTime(q.opensAt)}` : 'ক্লাসের দিন ট্রেইনার কুইজ খুলে দেবেন।'}
          </p>
        )}
        {q.state === 'missed' && <p className="rounded-2xl bg-red-50 p-4 text-red-800">পরীক্ষার সময় শেষ হয়ে গেছে। ট্রেইনারের সাথে যোগাযোগ করুন।</p>}
        {q.state === 'locked' && <p className="rounded-2xl bg-cream p-4 text-ink/70">এখনো খোলা হয়নি।</p>}
      </div>
      <p className="mt-8 text-sm text-ink/50">টিপ: কুইজের আগে স্লাইড ও গাইডেড ল্যাব শেষ করে নিন।</p>
    </section>
  );
}
