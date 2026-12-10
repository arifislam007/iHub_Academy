import { useState } from 'react';
import {
  ArrowRight, Award, BookOpen, CalendarClock, CheckCircle2, Clock, Loader2, Lock, PartyPopper, PlayCircle, RotateCw,
  Sparkles, Target, Trophy, XCircle,
} from 'lucide-react';
import {
  api, ApiError, attemptCache, bn, bnDateTime, dayDone, go,
  type Attempt, type Enrollment, type Me, type ModuleOverview,
} from './api';
import { Chip, DayIcon, greeting, pct, ProgressBar, ProgressRing } from './ui';

export function Dashboard({ me, onChanged }: { me: Me; onChanged: () => void }) {
  if (!me.enrollments.length) {
    return (
      <div className="surface-card mx-auto max-w-xl p-8 text-center">
        <p className="text-lg font-semibold">আপনার কোনো সক্রিয় কোর্স নেই।</p>
        <p className="mt-2 text-ink/70">নতুন কোর্সে ভর্তি হতে “আরও কোর্স” দেখুন, অথবা সেন্টারে যোগাযোগ করুন।</p>
        <a href="#/shop" className="brand-button-primary mt-5">আরও কোর্স</a>
      </div>
    );
  }
  return (
    <div className="space-y-10">
      {me.enrollments.map((e) => (
        <CourseSection key={e.enrollmentId} name={me.student.name} enrollment={e} onChanged={onChanged} />
      ))}
    </div>
  );
}

/** What the student should do now: an open/unfinished quiz, else the next scheduled one. */
function nextUp(modules: ModuleOverview[]) {
  return (
    modules.find((m) => m.quiz.state === 'in_progress') ||
    modules.find((m) => m.quiz.state === 'open') ||
    modules.find((m) => m.quiz.state === 'not_open' && m.quiz.opensAt) ||
    null
  );
}

function CourseSection({ name, enrollment: e, onChanged }: { name: string; enrollment: Enrollment; onChanged: () => void }) {
  const [confirm, setConfirm] = useState<ModuleOverview | null>(null);
  const done = e.modules.filter(dayDone).length;
  const next = nextUp(e.modules);
  const quizPct = pct(e.marks.dailyScore, e.marks.dailyMax);

  return (
    <section className="space-y-6">
      {/* Welcome banner + what to do now */}
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <div className="relative overflow-hidden rounded-[2rem] bg-shonar p-6 text-white shadow-[0_24px_60px_-28px_rgba(11,110,79,0.8)] sm:p-8">
          <div className="pointer-events-none absolute -right-16 -top-16 h-56 w-56 rounded-full bg-white/10" aria-hidden="true" />
          <div className="pointer-events-none absolute -bottom-20 right-24 h-40 w-40 rounded-full bg-sunrise/20" aria-hidden="true" />
          <div className="relative flex flex-col gap-6 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <p className="flex items-center gap-2 text-white/80">
                <Sparkles className="h-4 w-4 text-sunrise" aria-hidden="true" />
                {greeting()},
              </p>
              <h1 className="mt-1 text-2xl font-bold sm:text-3xl lg:text-4xl">{name}</h1>
              <p className="mt-3 text-lg font-semibold text-white/95">{e.course.titleBn}</p>
              <p className="mt-1 text-sm text-white/75">
                {e.regNo && <>রেজি. নং {e.regNo} · </>}ব্যাচ {bn(e.batch)}
              </p>
            </div>
            <ProgressRing
              value={done}
              max={e.modules.length}
              size={128}
              stroke={11}
              tone="dark"
              label={
                <>
                  <span className="text-3xl font-bold">{bn(done)}/{bn(e.modules.length)}</span>
                  <span className="text-xs text-white/80">দিন সম্পন্ন</span>
                </>
              }
            />
          </div>
        </div>

        <NextUpCard module={next} allDone={done === e.modules.length} onStart={setConfirm} />
      </div>

      <CertificateBanner enrollment={e} />

      {/* Score cards */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <StatCard icon={<CheckCircle2 className="h-5 w-5" />} label="সম্পন্ন দিন" value={`${bn(done)}/${bn(e.modules.length)}`}>
          <ProgressBar value={done} max={e.modules.length} className="mt-3" />
        </StatCard>
        <StatCard icon={<Target className="h-5 w-5" />} label="দৈনিক কুইজ" value={`${bn(e.marks.dailyScore)}/${bn(e.marks.dailyMax)}`}>
          <p className="mt-2 text-xs text-ink/60">গড় {bn(quizPct)}% · {bn(e.marks.dailyOutOf)}-এ {bn(e.marks.dailyScaled)}</p>
        </StatCard>
        <StatCard icon={<Trophy className="h-5 w-5" />} label="ফাইনাল পরীক্ষা" value={e.marks.finalScore === null ? '—' : `${bn(e.marks.finalScore)}/${bn(e.marks.finalMax)}`}>
          <p className="mt-2 text-xs text-ink/60">{e.marks.finalScaled === null ? (() => { const f = e.modules.find((m) => m.quiz.kind === 'final'); return f ? `দিন ${bn(f.day)}-এ হবে` : 'এই কোর্সে ফাইনাল নেই'; })() : `${bn(e.marks.finalOutOf)}-এ ${bn(e.marks.finalScaled)}`}</p>
        </StatCard>
        <StatCard icon={<Award className="h-5 w-5" />} label="সার্টিফিকেট" value={e.certificate ? 'প্রস্তুত' : e.approvedAt ? 'অনুমোদিত' : 'চলমান'}>
          <p className="mt-2 text-xs text-ink/60">{e.certificate ? e.certificate.certificateNo : 'কোর্স শেষে ট্রেইনারের অনুমোদন'}</p>
        </StatCard>
      </div>

      {/* Days */}
      <div>
        <div className="mb-4 flex items-end justify-between gap-3">
          <h2 className="text-xl font-bold sm:text-2xl">ক্লাসসমূহ</h2>
          <p className="text-sm text-ink/60">{bn(e.modules.length)} দিনের কোর্স</p>
        </div>
        <ol className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
          {e.modules.map((m) => (
            <li key={m.id} className="flex">
              <DayCard module={m} onStart={() => setConfirm(m)} />
            </li>
          ))}
        </ol>
      </div>

      {confirm && (
        <StartDialog enrollmentId={e.enrollmentId} module={confirm} onClose={() => setConfirm(null)} onFailed={onChanged} />
      )}
    </section>
  );
}

function NextUpCard({ module: m, allDone, onStart }: { module: ModuleOverview | null; allDone: boolean; onStart: (m: ModuleOverview) => void }) {
  const base = 'flex flex-col justify-between gap-5 rounded-[2rem] border p-6 sm:p-7';
  if (!m) {
    return (
      <div className={`${base} border-ink/10 bg-white`}>
        <div>
          <p className="flex items-center gap-2 text-sm font-semibold text-shonar">
            {allDone ? <PartyPopper className="h-4 w-4" aria-hidden="true" /> : <CalendarClock className="h-4 w-4" aria-hidden="true" />}
            {allDone ? 'অভিনন্দন!' : 'পরবর্তী কাজ'}
          </p>
          <p className="mt-2 text-xl font-bold">{allDone ? 'সব কুইজ ও পরীক্ষা সম্পন্ন হয়েছে।' : 'এই মুহূর্তে কোনো কুইজ খোলা নেই।'}</p>
          <p className="mt-2 text-ink/70">{allDone ? 'ট্রেইনারের অনুমোদনের পর সার্টিফিকেট এখানে দেখা যাবে।' : 'ক্লাসের দিন ট্রেইনার কুইজ খুলে দেবেন।'}</p>
        </div>
      </div>
    );
  }
  const q = m.quiz;
  const isFinal = q.kind === 'final';
  const live = q.state === 'open' || q.state === 'in_progress';
  return (
    <div className={`${base} ${live ? 'border-sunrise bg-sunrise/15' : 'border-ink/10 bg-white'}`}>
      <div>
        <p className="flex items-center gap-2 text-sm font-semibold text-shonar">
          {live ? <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-red-500" aria-hidden="true" /> : <CalendarClock className="h-4 w-4" aria-hidden="true" />}
          {live ? 'এখন করুন' : 'পরবর্তী কুইজ'}
        </p>
        <p className="mt-2 text-xl font-bold leading-snug">
          দিন {bn(m.day)} · {isFinal ? 'ফাইনাল পরীক্ষা' : 'দৈনিক কুইজ'}
        </p>
        <p className="mt-1 text-ink/70">{m.titleBn}</p>
        <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm text-ink/70">
          <span>{bn(q.questions)}টি প্রশ্ন</span>
          <span>{bn(q.minutes)} মিনিট</span>
          {q.state === 'open' && q.closesAt && <span>শেষ: {bnDateTime(q.closesAt)}</span>}
          {q.state === 'not_open' && q.opensAt && <span>শুরু: {bnDateTime(q.opensAt)}</span>}
        </p>
      </div>
      {q.state === 'open' && (
        <button type="button" className="brand-button-primary w-full text-lg sm:w-auto sm:self-start" onClick={() => onStart(m)}>
          <PlayCircle className="h-5 w-5" aria-hidden="true" />
          শুরু করুন
        </button>
      )}
      {q.state === 'in_progress' && (
        <a className="brand-button-primary w-full text-lg sm:w-auto sm:self-start" href={`#/quiz/${q.attemptId}`}>
          <RotateCw className="h-5 w-5" aria-hidden="true" />
          চালিয়ে যান
        </a>
      )}
    </div>
  );
}

function StatCard({ icon, label, value, children }: { icon: JSX.Element; label: string; value: string; children?: React.ReactNode }) {
  return (
    <div className="rounded-3xl border border-ink/10 bg-white p-4 sm:p-5">
      <div className="flex items-center gap-2 text-sm text-ink/70">
        <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-mint text-shonar" aria-hidden="true">{icon}</span>
        {label}
      </div>
      <p className="mt-3 truncate text-2xl font-bold sm:text-3xl">{value}</p>
      {children}
    </div>
  );
}

function CertificateBanner({ enrollment: e }: { enrollment: Enrollment }) {
  if (e.certificate) {
    const no = e.certificate.certificateNo;
    return (
      <div className="flex flex-col gap-4 rounded-[2rem] border border-sunrise/60 bg-gradient-to-r from-sunrise/25 to-sunrise/5 p-5 sm:flex-row sm:items-center sm:p-6">
        <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-white text-shonar shadow-sm">
          <Award className="h-8 w-8" aria-hidden="true" />
        </span>
        <div className="flex-1">
          <p className="text-lg font-bold">অভিনন্দন! আপনার সার্টিফিকেট তৈরি হয়েছে।</p>
          <p className="text-sm text-ink/70">সার্টিফিকেট নম্বর: {no}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <a className="brand-button-green px-5 py-2.5 text-sm" href={`/certificate/certificate.html?no=${encodeURIComponent(no)}`} target="_blank" rel="noreferrer">
            সার্টিফিকেট দেখুন
          </a>
          <a className="brand-button-secondary px-5 py-2.5 text-sm" href={`/#verify?no=${encodeURIComponent(no)}`} target="_blank" rel="noreferrer">
            যাচাই লিংক
          </a>
        </div>
      </div>
    );
  }
  if (e.approvedAt) {
    return (
      <div className="rounded-[2rem] border border-shonar/30 bg-mint p-5 sm:p-6">
        <p className="font-bold text-shonar">কোর্স সম্পন্ন হয়েছে — ট্রেইনার অনুমোদন দিয়েছেন।</p>
        <p className="mt-1 text-sm text-ink/70">{e.regNo ? 'সার্টিফিকেট পেতে সেন্টারে সার্টিফিকেট ফি (১০০ টাকা) পরিশোধ করুন।' : 'সার্টিফিকেট শিগগিরই এখানে দেখা যাবে।'}</p>
      </div>
    );
  }
  return null;
}

function DayCard({ module: m, onStart }: { module: ModuleOverview; onStart: () => void }) {
  const q = m.quiz;
  const quizName = q.kind === 'final' ? 'ফাইনাল পরীক্ষা' : 'দৈনিক কুইজ';
  const live = q.state === 'open' || q.state === 'in_progress';

  let status: JSX.Element;
  let action: JSX.Element | null = null;
  switch (q.state) {
    case 'locked':
      status = <Chip icon={<Lock className="h-3.5 w-3.5" />} tone="muted">এখনো খোলা হয়নি</Chip>;
      break;
    case 'not_open':
      status = (
        <Chip icon={<CalendarClock className="h-3.5 w-3.5" />} tone="muted">
          {q.opensAt ? `শুরু: ${bnDateTime(q.opensAt)}` : `${quizName} এখনো শুরু হয়নি`}
        </Chip>
      );
      break;
    case 'open':
      status = (
        <Chip icon={<Clock className="h-3.5 w-3.5" />} tone="live">
          {quizName} চলছে{q.closesAt ? ` · শেষ ${bnDateTime(q.closesAt)}` : ''}
        </Chip>
      );
      action = (
        <button type="button" className="brand-button-primary w-full py-2.5" onClick={onStart}>
          <PlayCircle className="h-5 w-5" aria-hidden="true" />
          {quizName} শুরু করুন
        </button>
      );
      break;
    case 'in_progress':
      status = <Chip icon={<Clock className="h-3.5 w-3.5" />} tone="live">{quizName} চলমান</Chip>;
      action = (
        <a className="brand-button-primary w-full py-2.5" href={`#/quiz/${q.attemptId}`}>
          <RotateCw className="h-5 w-5" aria-hidden="true" />
          চালিয়ে যান
        </a>
      );
      break;
    case 'none':
      status = <Chip icon={<BookOpen className="h-3.5 w-3.5" />} tone="done">ক্লাস খোলা আছে</Chip>;
      break;
    case 'submitted':
      status = <Chip icon={<CheckCircle2 className="h-3.5 w-3.5" />} tone="done">সম্পন্ন</Chip>;
      action = (
        <a className="group flex w-full items-center justify-between rounded-2xl bg-mint px-4 py-3 font-semibold text-shonar hover:bg-shonar hover:text-white" href={`#/result/${q.attemptId}`}>
          <span>প্রাপ্ত নম্বর {bn(q.score ?? 0)}/{bn(q.maxScore)}</span>
          <span className="flex items-center gap-1 text-sm">
            ফলাফল <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
          </span>
        </a>
      );
      break;
    default:
      status = <Chip icon={<XCircle className="h-3.5 w-3.5" />} tone="missed">{quizName}-এ অংশ নেননি</Chip>;
  }

  return (
    <article
      className={`flex w-full flex-col rounded-3xl border bg-white p-5 transition-shadow ${live ? 'border-sunrise shadow-[0_18px_40px_-24px_rgba(240,180,0,0.9)]' : 'border-ink/10 hover:shadow-md'} ${q.state === 'locked' ? 'opacity-75' : ''}`}
    >
      <div className="flex items-start gap-4">
        <span className={`flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl ${m.unlocked ? 'bg-shonar text-white' : 'bg-ink/5 text-ink/40'}`}>
          <DayIcon day={m.day} className="h-7 w-7" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-bold uppercase tracking-wide text-shonar">দিন {bn(m.day)}{q.kind === 'final' ? ' · ফাইনাল' : ''}</p>
          <h3 className="mt-0.5 font-bold leading-snug">
            {m.unlocked ? <a href={`#/day/${m.id}`} className="hover:text-shonar hover:underline">{m.titleBn}</a> : m.titleBn}
          </h3>
          <p className="text-sm text-ink/60">{m.titleEn}</p>
        </div>
      </div>
      <div className="mt-4 flex flex-1 flex-col justify-end gap-3">
        {m.unlocked && m.progress.total > 0 && (
          <div>
            <div className="mb-1 flex justify-between text-xs text-ink/60">
              <span>ক্লাসের কাজ</span>
              <span>{bn(m.progress.done)}/{bn(m.progress.total)}</span>
            </div>
            <ProgressBar value={m.progress.done} max={m.progress.total} className="h-1.5" />
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2">
          {status}
          {q.kind !== 'none' && <span className="text-xs text-ink/50">{bn(q.questions)} প্রশ্ন · {bn(q.minutes)} মিনিট</span>}
        </div>
        {m.unlocked && (
          <a className="group flex w-full items-center justify-between rounded-2xl border-2 border-shonar/20 px-4 py-2.5 font-semibold text-shonar hover:border-shonar hover:bg-mint" href={`#/day/${m.id}`}>
            <span className="flex items-center gap-2">
              <BookOpen className="h-5 w-5" aria-hidden="true" />
              ক্লাস খুলুন{m.slides ? ` · ${bn(m.slides)} স্লাইড` : ''}{m.videos ? ` · ${bn(m.videos)} ভিডিও` : ''}
            </span>
            <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
          </a>
        )}
        {action}
      </div>
    </article>
  );
}

export function StartDialog({ enrollmentId, module: m, onClose, onFailed }: {
  enrollmentId: number;
  module: ModuleOverview;
  onClose: () => void;
  onFailed: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const isFinal = m.quiz.kind === 'final';

  const start = async () => {
    setBusy(true);
    setError('');
    try {
      const attempt = await api<Attempt>(`/enrollments/${enrollmentId}/modules/${m.id}/quiz`, { method: 'POST' });
      attemptCache.set(attempt.id, attempt);
      go(`#/quiz/${attempt.id}`);
    } catch (err) {
      if (err instanceof ApiError && err.status === 409 && typeof err.data.attemptId === 'number') {
        go(`#/result/${err.data.attemptId}`);
        return;
      }
      setError(err instanceof Error ? err.message : 'শুরু করা যায়নি।');
      setBusy(false);
      onFailed();
    }
  };

  const rules = [
    `মোট ${bn(m.quiz.questions)}টি MCQ প্রশ্ন, প্রতিটি ১ নম্বর`,
    `সময় ${bn(m.quiz.minutes)} মিনিট — শুরু করলেই সময় গণনা শুরু হবে`,
    'একবারই অংশ নেওয়া যাবে',
    'সময় শেষ হলে উত্তর স্বয়ংক্রিয়ভাবে জমা হবে',
    'ইন্টারনেট চলে গেলেও দেওয়া উত্তর সংরক্ষিত থাকবে',
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-ink/50 p-4 sm:items-center" role="dialog" aria-modal="true" aria-labelledby="start-title">
      <div className="w-full max-w-lg rounded-[2rem] bg-white p-6 shadow-2xl sm:p-8">
        <div className="flex items-center gap-4">
          <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-shonar text-white">
            <DayIcon day={m.day} className="h-7 w-7" />
          </span>
          <div>
            <p className="text-sm font-semibold text-shonar">দিন {bn(m.day)}</p>
            <h2 id="start-title" className="text-xl font-bold">{isFinal ? 'ফাইনাল পরীক্ষা' : 'দৈনিক কুইজ'}</h2>
          </div>
        </div>
        <ul className="mt-6 space-y-3">
          {rules.map((r) => (
            <li key={r} className="flex gap-3 text-ink/80">
              <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-shonar" aria-hidden="true" />
              {r}
            </li>
          ))}
        </ul>
        {error && <p role="alert" className="mt-5 rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p>}
        <div className="mt-7 flex gap-3">
          <button type="button" className="brand-button-secondary flex-1 px-4" onClick={onClose} disabled={busy}>
            পরে
          </button>
          <button type="button" className="brand-button-green flex-1 px-4" onClick={start} disabled={busy}>
            {busy && <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />}
            এখন শুরু করুন
          </button>
        </div>
      </div>
    </div>
  );
}
