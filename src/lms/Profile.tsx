import { useState, type FormEvent } from 'react';
import { Award, KeyRound, Loader2, LogOut, Phone, ShieldCheck } from 'lucide-react';
import { HELPLINE } from '../app/lib/freeCourse';
import { api, bn, dayDone, type Enrollment, type Me } from './api';
import { DayIcon, pct, ProgressBar, ProgressRing } from './ui';

export function Profile({ me, onLogout }: { me: Me; onLogout: () => void }) {
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold sm:text-3xl">প্রোফাইল ও ফলাফল</h1>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px] lg:items-start">
        <div className="space-y-6">
          {me.enrollments.map((e) => (
            <CourseResults key={e.enrollmentId} enrollment={e} />
          ))}
        </div>

        <aside className="space-y-6 lg:sticky lg:top-8">
          <section className="surface-card p-6 text-center">
            <span className="mx-auto flex h-20 w-20 items-center justify-center rounded-full bg-shonar text-2xl font-bold text-white">
              {me.student.name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase()}
            </span>
            <h2 className="mt-3 text-xl font-bold">{me.student.name}</h2>
            <p className="text-sm text-ink/60">{me.student.phone}</p>
            <a href={`tel:${HELPLINE}`} className="mt-4 inline-flex items-center gap-2 text-sm text-shonar underline">
              <Phone className="h-4 w-4" aria-hidden="true" />
              সাহায্য: {HELPLINE}
            </a>
          </section>

          <ChangePin />

          <button type="button" className="brand-button-secondary w-full" onClick={onLogout}>
            <LogOut className="h-5 w-5" aria-hidden="true" />
            লগআউট
          </button>
        </aside>
      </div>
    </div>
  );
}

function CourseResults({ enrollment: e }: { enrollment: Enrollment }) {
  const done = e.modules.filter(dayDone).length;
  return (
    <section className="surface-card overflow-hidden">
      <div className="flex flex-col gap-5 border-b border-ink/10 p-6 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="text-xl font-bold">{e.course.titleBn}</h2>
          <p className="text-sm text-ink/60">
            {e.regNo && <>রেজি. নং {e.regNo} · </>}ব্যাচ {bn(e.batch)}
          </p>
        </div>
        <div className="flex gap-4">
          <MarkBox label={`দৈনিক কুইজ (${bn(e.marks.dailyOutOf)})`} value={bn(e.marks.dailyScaled)} sub={`${bn(e.marks.dailyScore)}/${bn(e.marks.dailyMax)}`} />
          <MarkBox
            label={`ফাইনাল (${bn(e.marks.finalOutOf)})`}
            value={e.marks.finalScaled === null ? '—' : bn(e.marks.finalScaled)}
            sub={e.marks.finalScore === null ? 'বাকি' : `${bn(e.marks.finalScore)}/${bn(e.marks.finalMax)}`}
          />
        </div>
      </div>

      <ul className="divide-y divide-ink/5">
        {e.modules.map((m) => {
          const q = m.quiz;
          const submitted = q.state === 'submitted';
          return (
            <li key={m.id} className="flex items-center gap-4 px-6 py-4">
              <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${m.unlocked ? 'bg-mint text-shonar' : 'bg-ink/5 text-ink/30'}`}>
                <DayIcon day={m.day} className="h-5 w-5" />
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold text-shonar">দিন {bn(m.day)}{q.kind === 'final' ? ' · ফাইনাল' : ''}</p>
                <p className="truncate font-semibold">{m.titleBn}</p>
                {submitted && <ProgressBar value={q.score ?? 0} max={q.maxScore} className="mt-2 max-w-sm" />}
              </div>
              <div className="shrink-0 text-right">
                {submitted ? (
                  <a className="block rounded-xl bg-mint px-3 py-2 font-bold tabular-nums text-shonar hover:bg-shonar hover:text-white" href={`#/result/${q.attemptId}`}>
                    {bn(q.score ?? 0)}/{bn(q.maxScore)}
                    <span className="block text-xs font-normal">{bn(pct(q.score ?? 0, q.maxScore))}%</span>
                  </a>
                ) : q.state === 'missed' ? (
                  <span className="text-sm font-semibold text-red-700">অংশ নেননি</span>
                ) : (
                  <span className="text-sm text-ink/40">{q.state === 'locked' ? 'খোলা হয়নি' : q.kind === 'none' ? 'কুইজ নেই' : 'বাকি'}</span>
                )}
              </div>
            </li>
          );
        })}
      </ul>

      <div className="flex flex-col gap-4 border-t border-ink/10 bg-cream/60 p-6 sm:flex-row sm:items-center">
        <ProgressRing
          value={done}
          max={e.modules.length}
          size={72}
          stroke={7}
          label={<span className="text-sm font-bold">{bn(done)}/{bn(e.modules.length)}</span>}
        />
        <p className="flex-1 text-sm text-ink/70">
          উপস্থিতি ও ব্যবহারিক কাজের নম্বর ট্রেইনার যোগ করবেন। সনদের জন্য কমপক্ষে ৬ দিন উপস্থিতি ও মোট ৬০% নম্বর প্রয়োজন।
        </p>
        {e.certificate && (
          <a
            className="brand-button-green shrink-0 px-5 py-2.5 text-sm"
            href={`/certificate/certificate.html?no=${encodeURIComponent(e.certificate.certificateNo)}`}
            target="_blank"
            rel="noreferrer"
          >
            <Award className="h-5 w-5" aria-hidden="true" />
            সার্টিফিকেট
          </a>
        )}
      </div>
    </section>
  );
}

function MarkBox({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="min-w-[120px] rounded-2xl bg-mint px-4 py-3 text-center">
      <p className="text-xs text-ink/70">{label}</p>
      <p className="text-2xl font-bold text-shonar">{value}</p>
      <p className="text-xs text-ink/60">{sub}</p>
    </div>
  );
}

function ChangePin() {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (next !== again) {
      setMsg({ ok: false, text: 'নতুন PIN দুইবার একই হতে হবে।' });
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      await api('/me/pin', { method: 'POST', body: { currentPin: current, newPin: next } });
      setMsg({ ok: true, text: 'PIN পরিবর্তন হয়েছে। অন্য সব ডিভাইস থেকে লগআউট করা হয়েছে।' });
      setCurrent('');
      setNext('');
      setAgain('');
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'পরিবর্তন করা যায়নি।' });
    } finally {
      setBusy(false);
    }
  };

  const pinInput = (id: string, label: string, value: string, set: (v: string) => void, autoComplete: string) => (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-sm font-semibold">{label}</label>
      <input
        id={id}
        className="form-field tracking-[0.3em]"
        type="password"
        inputMode="numeric"
        autoComplete={autoComplete}
        maxLength={6}
        value={value}
        onChange={(e) => set(e.target.value.replace(/\D/g, ''))}
        required
      />
    </div>
  );

  return (
    <form onSubmit={submit} className="surface-card space-y-4 p-6">
      <div>
        <h2 className="flex items-center gap-2 text-lg font-bold">
          <KeyRound className="h-5 w-5 text-shonar" aria-hidden="true" />
          PIN পরিবর্তন
        </h2>
        <p className="mt-1 flex items-center gap-1.5 text-xs text-ink/60">
          <ShieldCheck className="h-4 w-4" aria-hidden="true" />
          নিজের PIN কাউকে জানাবেন না
        </p>
      </div>
      {pinInput('pin-current', 'বর্তমান PIN', current, setCurrent, 'current-password')}
      {pinInput('pin-new', 'নতুন PIN (৬ সংখ্যা)', next, setNext, 'new-password')}
      {pinInput('pin-again', 'নতুন PIN আবার লিখুন', again, setAgain, 'new-password')}
      {msg && (
        <p role="status" className={`rounded-xl p-3 text-sm ${msg.ok ? 'bg-mint text-shonar' : 'bg-red-50 text-red-800'}`}>
          {msg.text}
        </p>
      )}
      <button type="submit" className="brand-button-green w-full" disabled={busy || current.length < 4 || next.length !== 6 || again.length !== 6}>
        {busy && <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />}
        PIN পরিবর্তন করুন
      </button>
    </form>
  );
}
