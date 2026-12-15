import { useState, type FormEvent } from 'react';
import { ArrowLeft, Award, BarChart3, CheckCircle2, ClipboardCheck, GraduationCap, KeyRound, Loader2, Mail, Phone, Smartphone, User, UserPlus } from 'lucide-react';
import { HELPLINE } from '../app/lib/freeCourse';
import { api } from './api';

const FEATURES = [
  { icon: ClipboardCheck, title: 'প্রতিদিনের কুইজ', text: 'ক্লাস শেষে অনলাইনে কুইজ দিন' },
  { icon: BarChart3, title: 'তাৎক্ষণিক ফলাফল', text: 'জমা দিলেই নম্বর ও ভুলগুলো দেখুন' },
  { icon: Smartphone, title: 'যেকোনো জায়গা থেকে', text: 'মোবাইল বা কম্পিউটার — দুটোতেই চলে' },
  { icon: Award, title: 'অনলাইন সার্টিফিকেট', text: 'কোর্স শেষে যাচাইযোগ্য সার্টিফিকেট' },
];

type Mode = 'login' | 'signup' | 'reset';

export function Login({ onSuccess }: { onSuccess: () => void }) {
  const [mode, setMode] = useState<Mode>(() => (window.location.hash.includes('signup') ? 'signup' : 'login'));
  const [id, setId] = useState('');
  const [pin, setPin] = useState('');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [website, setWebsite] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState('');

  const go = (m: Mode) => {
    setMode(m);
    setError('');
    setDone('');
  };

  const run = async (e: FormEvent, fn: () => Promise<void>) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'কিছু একটা সমস্যা হয়েছে। আবার চেষ্টা করুন।');
    } finally {
      setBusy(false);
    }
  };

  const login = (e: FormEvent) =>
    run(e, async () => {
      await api('/login', { method: 'POST', body: { login: id, pin } });
      onSuccess();
    });

  const signup = (e: FormEvent) =>
    run(e, async () => {
      const r = await api<{ message: string }>('/signup', { method: 'POST', body: { name, email, phone, website } });
      setDone(r.message);
      setId(email.trim());
    });

  const reset = (e: FormEvent) =>
    run(e, async () => {
      const r = await api<{ message: string }>('/pin-reset', { method: 'POST', body: { email } });
      setDone(r.message);
      setId(email.trim());
    });

  const alert = error && (
    <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">
      {error}
    </p>
  );

  const heading = {
    login: { title: 'লার্নিং পোর্টালে স্বাগতম', text: 'মোবাইল নম্বর বা ইমেইল এবং PIN দিয়ে লগইন করুন' },
    signup: { title: 'নতুন অ্যাকাউন্ট খুলুন', text: 'অ্যাকাউন্ট খুলে কোর্স কিনুন, ক্লাস করুন, সার্টিফিকেট পান' },
    reset: { title: 'PIN ভুলে গেছেন?', text: 'অ্যাকাউন্টের ইমেইল দিন — নতুন PIN ইমেইলে পাঠানো হবে' },
  }[mode];

  return (
    <div className="font-bangla grid min-h-screen bg-cream lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
      {/* Brand panel (desktop) */}
      <section className="relative hidden overflow-hidden bg-shonar p-12 text-white lg:flex lg:flex-col lg:justify-between xl:p-16">
        <div className="pointer-events-none absolute -right-24 -top-24 h-80 w-80 rounded-full bg-white/10" aria-hidden="true" />
        <div className="pointer-events-none absolute -bottom-32 -left-16 h-96 w-96 rounded-full bg-sunrise/15" aria-hidden="true" />
        <a href="/" className="relative flex items-center gap-3">
          <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-white/15">
            <GraduationCap className="h-7 w-7" aria-hidden="true" />
          </span>
          <span>
            <span className="block text-lg font-bold">সম্ভাবনা ইনোভেশন হাব</span>
            <span className="block text-sm text-white/75">Sombhabona iHub</span>
          </span>
        </a>
        <div className="relative max-w-xl">
          <h1 className="text-4xl font-bold leading-tight xl:text-5xl">শেখা শুরু হোক এখানেই</h1>
          <p className="mt-4 text-lg text-white/85">আপনার কোর্স, কুইজ, ফলাফল আর সার্টিফিকেট — সব এক জায়গায়।</p>
          <ul className="mt-10 grid gap-5 sm:grid-cols-2">
            {FEATURES.map((f) => (
              <li key={f.title} className="flex gap-3 rounded-2xl bg-white/10 p-4">
                <f.icon className="h-6 w-6 shrink-0 text-sunrise" aria-hidden="true" />
                <span>
                  <span className="block font-semibold">{f.title}</span>
                  <span className="block text-sm text-white/75">{f.text}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
        <p className="relative text-sm text-white/70">৭৫৬ আয়শা টাওয়ার (৪র্থ তলা), শেওড়াপাড়া, মিরপুর, ঢাকা</p>
      </section>

      {/* Form */}
      <section className="flex items-center justify-center px-4 py-10 sm:px-8">
        <div className="w-full max-w-md">
          <div className="mb-8 text-center lg:text-left">
            <span className="icon-tile mx-auto h-14 w-14 bg-shonar text-white lg:hidden">
              <GraduationCap className="h-8 w-8" aria-hidden="true" />
            </span>
            <h2 className="mt-4 text-3xl font-bold text-ink lg:mt-0">{heading.title}</h2>
            <p className="mt-2 text-ink/70">{heading.text}</p>
          </div>

          {done ? (
            <div className="surface-card space-y-5 p-6 text-center sm:p-8" role="status">
              <CheckCircle2 className="mx-auto h-12 w-12 text-shonar" aria-hidden="true" />
              <p className="text-lg leading-8 text-ink/85">{done}</p>
              <button type="button" className="brand-button-green w-full py-3.5 text-lg" onClick={() => go('login')}>
                PIN পেয়েছি — লগইন করুন
              </button>
            </div>
          ) : mode === 'login' ? (
            <form onSubmit={login} className="surface-card space-y-5 p-6 sm:p-8" noValidate>
              <div>
                <label htmlFor="lms-id" className="mb-2 flex items-center gap-2 font-semibold">
                  <Phone className="h-4 w-4 text-shonar" aria-hidden="true" />
                  মোবাইল নম্বর বা ইমেইল
                </label>
                <input
                  id="lms-id"
                  className="form-field text-lg"
                  type="text"
                  inputMode="email"
                  autoComplete="username"
                  autoCapitalize="none"
                  spellCheck={false}
                  placeholder="01XXXXXXXXX বা you@example.com"
                  value={id}
                  onChange={(e) => setId(e.target.value)}
                  maxLength={254}
                  required
                />
              </div>

              <div>
                <label htmlFor="lms-pin" className="mb-2 flex items-center gap-2 font-semibold">
                  <KeyRound className="h-4 w-4 text-shonar" aria-hidden="true" />
                  PIN
                </label>
                <input
                  id="lms-pin"
                  className="form-field text-lg tracking-[0.4em]"
                  type="password"
                  inputMode="numeric"
                  autoComplete="current-password"
                  placeholder="••••••"
                  value={pin}
                  onChange={(e) => setPin(e.target.value.replace(/[^\d০-৯]/g, ''))}
                  maxLength={8}
                  required
                />
                <div className="mt-1.5 flex items-center justify-between gap-3 text-sm">
                  <span className="text-ink/60">৬ সংখ্যার PIN — ইমেইল বা সেন্টার থেকে পাওয়া</span>
                  <button type="button" className="shrink-0 font-semibold text-shonar underline" onClick={() => { setEmail(id.includes('@') ? id : ''); go('reset'); }}>
                    PIN ভুলে গেছেন?
                  </button>
                </div>
              </div>

              {alert}

              <button type="submit" className="brand-button-green w-full py-3.5 text-lg" disabled={busy || !id || !pin}>
                {busy && <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />}
                লগইন করুন
              </button>

              <div className="border-t border-ink/10 pt-5 text-center">
                <p className="text-sm text-ink/70">অ্যাকাউন্ট নেই?</p>
                <button type="button" className="brand-button-secondary mt-2 w-full" onClick={() => go('signup')}>
                  <UserPlus className="h-4 w-4" aria-hidden="true" /> নতুন অ্যাকাউন্ট খুলুন
                </button>
              </div>
            </form>
          ) : mode === 'signup' ? (
            <form onSubmit={signup} className="surface-card space-y-5 p-6 sm:p-8" noValidate>
              <Field id="su-name" icon={<User className="h-4 w-4 text-shonar" aria-hidden="true" />} label="আপনার নাম">
                <input id="su-name" className="form-field" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} maxLength={100} required />
              </Field>
              <Field id="su-email" icon={<Mail className="h-4 w-4 text-shonar" aria-hidden="true" />} label="ইমেইল" hint="PIN এই ইমেইলে পাঠানো হবে — এটিই আপনার লগইন">
                <input id="su-email" className="form-field" type="email" inputMode="email" autoComplete="email" autoCapitalize="none" spellCheck={false} placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={254} required />
              </Field>
              <Field id="su-phone" icon={<Phone className="h-4 w-4 text-shonar" aria-hidden="true" />} label="মোবাইল নম্বর" hint="ক্লাস ও ভর্তির তথ্যের জন্য; এটি দিয়েও লগইন করা যাবে">
                <input id="su-phone" className="form-field tracking-wide" type="tel" inputMode="tel" autoComplete="tel" placeholder="01XXXXXXXXX" value={phone} onChange={(e) => setPhone(e.target.value)} maxLength={20} required />
              </Field>
              {/* Honeypot: hidden from people */}
              <input type="text" name="website" value={website} onChange={(e) => setWebsite(e.target.value)} tabIndex={-1} autoComplete="off" className="hidden" aria-hidden="true" />

              {alert}

              <button type="submit" className="brand-button-green w-full py-3.5 text-lg" disabled={busy || !name || !email || !phone}>
                {busy && <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />}
                অ্যাকাউন্ট খুলুন
              </button>
              <BackToLogin onClick={() => go('login')} />
            </form>
          ) : (
            <form onSubmit={reset} className="surface-card space-y-5 p-6 sm:p-8" noValidate>
              <Field id="rs-email" icon={<Mail className="h-4 w-4 text-shonar" aria-hidden="true" />} label="অ্যাকাউন্টের ইমেইল">
                <input id="rs-email" className="form-field" type="email" inputMode="email" autoComplete="email" autoCapitalize="none" spellCheck={false} placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} maxLength={254} required />
              </Field>
              <p className="rounded-xl bg-mint/70 p-3 text-sm text-ink/75">নতুন PIN দিয়ে লগইন না করা পর্যন্ত আগের PIN-ও কাজ করবে। অ্যাকাউন্টে ইমেইল না থাকলে কল করুন <a className="font-semibold text-shonar underline" href={`tel:${HELPLINE}`}>{HELPLINE}</a></p>

              {alert}

              <button type="submit" className="brand-button-green w-full py-3.5 text-lg" disabled={busy || !email}>
                {busy && <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />}
                নতুন PIN পাঠান
              </button>
              <BackToLogin onClick={() => go('login')} />
            </form>
          )}

          <p className="mt-6 text-center text-sm">
            <a href="/" className="text-ink/70 underline hover:text-shonar">
              মূল ওয়েবসাইটে ফিরে যান
            </a>
          </p>
        </div>
      </section>
    </div>
  );
}

function Field({ id, icon, label, hint, children }: { id: string; icon: React.ReactNode; label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div>
      <label htmlFor={id} className="mb-2 flex items-center gap-2 font-semibold">
        {icon}
        {label}
      </label>
      {children}
      {hint && <p className="mt-1.5 text-sm text-ink/60">{hint}</p>}
    </div>
  );
}

function BackToLogin({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className="mx-auto flex items-center gap-1.5 text-sm font-semibold text-ink/70 hover:text-shonar" onClick={onClick}>
      <ArrowLeft className="h-4 w-4" aria-hidden="true" /> লগইনে ফিরে যান
    </button>
  );
}
