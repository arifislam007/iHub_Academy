import { useEffect, useState } from 'react';
import { CheckCircle2, Loader2, TicketPercent, X } from 'lucide-react';
import { toBn } from '../lib/freeCourse';

/** Price as computed by the server: course fee → campaign offer → coupon. */
export type Quote = {
  listPrice: number;
  offerPrice: number | null;
  offerEndsAt: string | null;
  coupon: { code: string; kind: 'percent' | 'amount'; value: number; saved: number } | null;
  couponError: string | null;
  discount: number;
  final: number;
};

export const tk = (n: number) => (n > 0 ? `৳${toBn((Math.round(n * 100) / 100).toLocaleString('en-US'))}` : 'ফ্রি');

/** Big price with the regular price crossed out when there is a discount. */
export function QuotePrice({ quote, size = 'lg', tone = 'light' }: { quote: Quote; size?: 'lg' | 'xl'; tone?: 'light' | 'dark' }) {
  const off = quote.discount > 0;
  const pct = off && quote.listPrice > 0 ? Math.round((quote.discount / quote.listPrice) * 100) : 0;
  return (
    <div className="flex flex-wrap items-end gap-x-3 gap-y-1">
      <span className={`${size === 'xl' ? 'text-5xl' : 'text-4xl'} font-bold ${tone === 'dark' ? 'text-sunrise' : 'text-shonar'}`}>{tk(quote.final)}</span>
      {off && (
        <>
          <span className={`pb-1 text-xl line-through ${tone === 'dark' ? 'text-white/60' : 'text-ink/45'}`}>{tk(quote.listPrice)}</span>
          {pct > 0 && <span className="mb-1.5 rounded-full bg-red-600 px-2.5 py-0.5 text-sm font-bold text-white">{toBn(pct)}% ছাড়</span>}
        </>
      )}
    </div>
  );
}

/** Coupon code box. `apply` asks the server for a new quote; the parent keeps the quote. */
export function CouponInput({
  applied,
  onApply,
  onRemove,
  disabled = false,
}: {
  applied: Quote['coupon'];
  onApply: (code: string) => Promise<string | null>;
  onRemove: () => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  if (applied) {
    return (
      <div className="flex items-center justify-between gap-3 rounded-2xl bg-mint px-4 py-3 text-sm">
        <span className="flex items-center gap-2 font-semibold text-shonar">
          <CheckCircle2 className="h-5 w-5" aria-hidden="true" /> কুপন {applied.code}: {tk(applied.saved)} ছাড়
        </span>
        <button type="button" className="rounded-full p-1 text-ink/50 hover:bg-white" onClick={onRemove} aria-label="কুপন বাদ দিন">
          <X className="h-4 w-4" />
        </button>
      </div>
    );
  }
  if (!open) {
    return (
      <button type="button" className="flex items-center gap-2 text-sm font-semibold text-shonar hover:underline" onClick={() => setOpen(true)} disabled={disabled}>
        <TicketPercent className="h-4 w-4" aria-hidden="true" /> কুপন কোড আছে?
      </button>
    );
  }
  const apply = async () => {
    if (!code.trim()) return;
    setBusy(true);
    setError('');
    const problem = await onApply(code.trim());
    setBusy(false);
    if (problem) setError(problem);
  };
  return (
    <div>
      <div className="flex gap-2">
        <input
          className="form-field flex-1 py-2.5 uppercase"
          value={code}
          onChange={(e) => { setCode(e.target.value); setError(''); }}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); apply(); } }}
          placeholder="কুপন কোড"
          maxLength={30}
          aria-label="কুপন কোড"
          autoFocus
        />
        <button type="button" className="brand-button-secondary px-5 py-2.5" onClick={apply} disabled={busy || disabled}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : 'প্রয়োগ'}
        </button>
      </div>
      {error && <p role="alert" className="mt-1.5 text-sm text-red-700">{error}</p>}
    </div>
  );
}

/** Time left until `until`, refreshed every second (null when passed or not set). */
export function useCountdown(until: string | null) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!until) return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [until]);
  if (!until) return null;
  const ms = new Date(until).getTime() - now;
  if (ms <= 0) return null;
  const s = Math.floor(ms / 1000);
  return { days: Math.floor(s / 86400), hours: Math.floor((s % 86400) / 3600), minutes: Math.floor((s % 3600) / 60), seconds: s % 60 };
}

export function Countdown({ until, label = 'অফার শেষ হতে বাকি', tone = 'light' }: { until: string | null; label?: string; tone?: 'light' | 'dark' }) {
  const left = useCountdown(until);
  if (!left) return null;
  const box = tone === 'dark' ? 'bg-white/10 ring-1 ring-white/20' : 'bg-ink text-white';
  return (
    <div>
      <p className={`text-sm font-semibold ${tone === 'dark' ? 'text-white/80' : 'text-ink/70'}`}>{label}</p>
      <div className="mt-2 flex gap-2" role="timer">
        {[
          [left.days, 'দিন'],
          [left.hours, 'ঘণ্টা'],
          [left.minutes, 'মিনিট'],
          [left.seconds, 'সেকেন্ড'],
        ].map(([n, l]) => (
          <span key={l as string} className={`min-w-[3.6rem] rounded-xl px-2 py-1.5 text-center ${box}`}>
            <span className="block text-xl font-bold tabular-nums">{toBn(String(n).padStart(2, '0'))}</span>
            <span className="block text-[11px] opacity-80">{l}</span>
          </span>
        ))}
      </div>
    </div>
  );
}
