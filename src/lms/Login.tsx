import { useState, type FormEvent } from 'react';
import { Award, BarChart3, ClipboardCheck, GraduationCap, KeyRound, Loader2, Phone, Smartphone } from 'lucide-react';
import { HELPLINE } from '../app/lib/freeCourse';
import { api } from './api';

const FEATURES = [
  { icon: ClipboardCheck, title: 'প্রতিদিনের কুইজ', text: 'ক্লাস শেষে অনলাইনে কুইজ দিন' },
  { icon: BarChart3, title: 'তাৎক্ষণিক ফলাফল', text: 'জমা দিলেই নম্বর ও ভুলগুলো দেখুন' },
  { icon: Smartphone, title: 'যেকোনো জায়গা থেকে', text: 'মোবাইল বা কম্পিউটার — দুটোতেই চলে' },
  { icon: Award, title: 'অনলাইন সার্টিফিকেট', text: 'কোর্স শেষে যাচাইযোগ্য সার্টিফিকেট' },
];

export function Login({ onSuccess }: { onSuccess: () => void }) {
  const [phone, setPhone] = useState('');
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api('/login', { method: 'POST', body: { phone, pin } });
      onSuccess();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'লগইন করা যায়নি।');
      setBusy(false);
    }
  };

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
            <h2 className="mt-4 text-3xl font-bold text-ink lg:mt-0">লার্নিং পোর্টালে স্বাগতম</h2>
            <p className="mt-2 text-ink/70">মোবাইল নম্বর ও PIN দিয়ে লগইন করুন</p>
          </div>

          <form onSubmit={submit} className="surface-card space-y-5 p-6 sm:p-8" noValidate>
            <div>
              <label htmlFor="lms-phone" className="mb-2 flex items-center gap-2 font-semibold">
                <Phone className="h-4 w-4 text-shonar" aria-hidden="true" />
                মোবাইল নম্বর
              </label>
              <input
                id="lms-phone"
                className="form-field text-lg tracking-wide"
                type="tel"
                inputMode="tel"
                autoComplete="username"
                placeholder="01XXXXXXXXX"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                maxLength={20}
                required
              />
              <p className="mt-1.5 text-sm text-ink/60">ভর্তির সময় যে নম্বর দিয়েছেন</p>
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
              <p className="mt-1.5 text-sm text-ink/60">সেন্টার থেকে WhatsApp-এ পাঠানো ৬ সংখ্যার PIN</p>
            </div>

            {error && (
              <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">
                {error}
              </p>
            )}

            <button type="submit" className="brand-button-green w-full py-3.5 text-lg" disabled={busy || !phone || !pin}>
              {busy && <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />}
              লগইন করুন
            </button>

            <p className="text-center text-sm text-ink/70">
              PIN পাননি বা ভুলে গেছেন? কল করুন{' '}
              <a className="font-semibold text-shonar underline" href={`tel:${HELPLINE}`}>
                {HELPLINE}
              </a>
            </p>
          </form>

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
