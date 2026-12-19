import { useRef, useState, type FormEvent } from 'react';
import { Award, Camera, KeyRound, Loader2, LogOut, Mail, Phone, ShieldCheck, Trash2 } from 'lucide-react';
import { HELPLINE } from '../app/lib/freeCourse';
import { api, bn, dayDone, uploadPhoto, type Enrollment, type Me } from './api';
import { Avatar, DayIcon, pct, ProgressBar, ProgressRing } from './ui';
import { AllCoursesList } from './Shop';
import { AttendanceSection, PaymentsSection } from './Records';

export function Profile({ me, onLogout, onChanged }: { me: Me; onLogout: () => void; onChanged: () => void }) {
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold sm:text-3xl">প্রোফাইল ও ফলাফল</h1>

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px] lg:items-start">
        <div className="space-y-6">
          {me.enrollments.length === 0 && (
            <section className="surface-card p-8 text-center">
              <p className="text-lg font-semibold">এখনো কোনো কোর্সের ফলাফল নেই।</p>
              <p className="mt-2 text-ink/70">কোর্সে ভর্তি হলে কুইজ ও পরীক্ষার নম্বর এখানে দেখা যাবে।</p>
              <a href="#/shop" className="brand-button-primary mt-5 px-5">কোর্স দেখুন</a>
            </section>
          )}
          {me.enrollments.map((e) => (
            <CourseResults key={e.enrollmentId} enrollment={e} />
          ))}
          <AttendanceSection />
          <PaymentsSection />
          <AllCoursesList />
        </div>

        <aside className="space-y-6 lg:sticky lg:top-8">
          <ProfileCard me={me} onChanged={onChanged} />

          <EmailCard current={me.student.email} onChanged={onChanged} />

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

/** Picture, name and contact; change or remove the picture. */
function ProfileCard({ me, onChanged }: { me: Me; onChanged: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const pick = async (file: File | undefined) => {
    if (!file) return;
    setError('');
    if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return setError('JPG, PNG বা WebP ছবি দিন।');
    if (file.size > 2 * 1024 * 1024) return setError('ছবিটি ২ MB-এর চেয়ে ছোট হতে হবে।');
    setBusy(true);
    try {
      await uploadPhoto(file);
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ছবি আপলোড করা যায়নি।');
    } finally {
      setBusy(false);
      if (input.current) input.current.value = '';
    }
  };

  const remove = async () => {
    setBusy(true);
    setError('');
    try {
      await api('/me/photo', { method: 'DELETE' });
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ছবি মুছে ফেলা যায়নি।');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="surface-card p-6 text-center">
      <div className="relative mx-auto w-fit">
        <Avatar name={me.student.name} photoUrl={me.student.photoUrl} size="h-24 w-24" text="text-3xl" />
        <button
          type="button"
          onClick={() => input.current?.click()}
          disabled={busy}
          className="absolute -bottom-1 -right-1 flex h-9 w-9 items-center justify-center rounded-full bg-sunrise text-ink shadow ring-2 ring-white hover:bg-sunrise/90"
          aria-label="প্রোফাইল ছবি বদলান"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Camera className="h-4 w-4" aria-hidden="true" />}
        </button>
        <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(e) => pick(e.target.files?.[0])} />
      </div>
      <h2 className="mt-4 text-xl font-bold">{me.student.name}</h2>
      <p className="text-sm text-ink/60">{me.student.phone}</p>
      {me.student.email && <p className="truncate text-sm text-ink/60">{me.student.email}</p>}
      {me.student.photoUrl && (
        <button type="button" onClick={remove} disabled={busy} className="mt-3 inline-flex items-center gap-1.5 text-xs font-semibold text-ink/60 hover:text-red-700">
          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" /> ছবি সরান
        </button>
      )}
      {error && <p role="alert" className="mt-3 rounded-xl bg-red-50 p-2 text-sm text-red-800">{error}</p>}
      <p className="mt-3 text-xs text-ink/50">JPG, PNG বা WebP · সর্বোচ্চ ২ MB</p>
      <a href={`tel:${HELPLINE}`} className="mt-4 inline-flex items-center gap-2 text-sm text-shonar underline">
        <Phone className="h-4 w-4" aria-hidden="true" />
        সাহায্য: {HELPLINE}
      </a>
    </section>
  );
}

/** Add or change the email used for login, purchase emails and "Forgot PIN". */
function EmailCard({ current, onChanged }: { current: string | null; onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState('');
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api('/me/email', { method: 'POST', body: { email, pin } });
      setSaved(true);
      setOpen(false);
      setEmail('');
      setPin('');
      onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ইমেইল সেভ করা যায়নি।');
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="surface-card p-6">
      <h2 className="flex items-center gap-2 text-lg font-bold">
        <Mail className="h-5 w-5 text-shonar" aria-hidden="true" />
        ইমেইল
      </h2>
      <p className="mt-1 text-sm text-ink/70">
        {current ? <>লগইন, কেনাকাটার ইমেইল ও “PIN ভুলে গেছেন?”-এর জন্য: <b className="break-all">{current}</b></> : 'ইমেইল যুক্ত করলে এটি দিয়ে লগইন করতে ও PIN ভুলে গেলে নতুন PIN পেতে পারবেন।'}
      </p>
      {saved && !open && <p role="status" className="mt-3 rounded-xl bg-mint p-2 text-sm text-shonar">ইমেইল সেভ হয়েছে।</p>}
      {!open ? (
        <button type="button" className="brand-button-secondary mt-4 w-full" onClick={() => { setOpen(true); setSaved(false); }}>
          {current ? 'ইমেইল বদলান' : 'ইমেইল যুক্ত করুন'}
        </button>
      ) : (
        <form onSubmit={submit} className="mt-4 space-y-3" noValidate>
          <label className="block text-sm font-semibold" htmlFor="new-email">নতুন ইমেইল</label>
          <input id="new-email" className="form-field" type="email" inputMode="email" autoComplete="email" autoCapitalize="none" spellCheck={false} value={email} onChange={(e) => setEmail(e.target.value)} maxLength={254} required />
          <label className="block text-sm font-semibold" htmlFor="email-pin">বর্তমান PIN</label>
          <input id="email-pin" className="form-field tracking-[0.3em]" type="password" inputMode="numeric" autoComplete="current-password" value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} maxLength={8} required />
          {error && <p role="alert" className="rounded-xl bg-red-50 p-2 text-sm text-red-800">{error}</p>}
          <div className="flex gap-2">
            <button type="button" className="brand-button-secondary flex-1" onClick={() => { setOpen(false); setError(''); }}>বাতিল</button>
            <button type="submit" className="brand-button-green flex-1" disabled={busy || !email || !pin}>
              {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />} সেভ করুন
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
