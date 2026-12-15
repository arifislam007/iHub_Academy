// Small shared UI pieces for the student LMS.
import { useEffect, useState, type ReactNode } from 'react';
import { BookOpen, Cloud, Cpu, FileText, Keyboard, Languages, Mail, Monitor, type LucideIcon } from 'lucide-react';
import { bn } from './api';

// One icon per day of the 7-day Basic Computer course (other courses fall back to a book)
const DAY_ICONS: Record<number, LucideIcon> = { 1: Monitor, 2: Cpu, 3: Keyboard, 4: Languages, 5: FileText, 6: Cloud, 7: Mail };

export function DayIcon({ day, className = 'h-6 w-6' }: { day: number; className?: string }) {
  const Icon = DAY_ICONS[day] || BookOpen;
  return <Icon className={className} aria-hidden="true" />;
}

/** Circular progress ring with the value in the middle. */
export function ProgressRing({
  value, max, size = 120, stroke = 10, label, tone = 'light',
}: { value: number; max: number; size?: number; stroke?: number; label?: ReactNode; tone?: 'light' | 'dark' }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const pct = max > 0 ? Math.min(Math.max(value / max, 0), 1) : 0;
  const track = tone === 'dark' ? 'rgba(255,255,255,0.18)' : 'rgba(14,42,34,0.08)';
  const bar = tone === 'dark' ? 'var(--brand-yellow)' : 'var(--brand-green)';
  return (
    <div className="relative inline-flex items-center justify-center" style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90" aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={track} strokeWidth={stroke} />
        <circle
          cx={size / 2} cy={size / 2} r={r} fill="none" stroke={bar} strokeWidth={stroke} strokeLinecap="round"
          strokeDasharray={c} strokeDashoffset={c * (1 - pct)} style={{ transition: 'stroke-dashoffset 600ms ease' }}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center">{label}</div>
    </div>
  );
}

export function ProgressBar({ value, max, className = '' }: { value: number; max: number; className?: string }) {
  const pct = max > 0 ? Math.round(Math.min(value / max, 1) * 100) : 0;
  return (
    <div className={`h-2.5 overflow-hidden rounded-full bg-ink/10 ${className}`} role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
      <div className="h-full rounded-full bg-shonar transition-all duration-500" style={{ width: `${pct}%` }} />
    </div>
  );
}

export type ChipTone = 'muted' | 'live' | 'done' | 'missed';

export function Chip({ icon, tone, children }: { icon?: ReactNode; tone: ChipTone; children: ReactNode }) {
  const tones: Record<ChipTone, string> = {
    muted: 'bg-ink/5 text-ink/70',
    live: 'bg-sunrise/30 text-ink',
    done: 'bg-mint text-shonar',
    missed: 'bg-red-50 text-red-700',
  };
  return (
    <span className={`pill ${tones[tone]}`}>
      {icon}
      {children}
    </span>
  );
}

/** "শুভ সকাল" etc., by Bangladesh time */
export function greeting() {
  const hour = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Dhaka', hour: 'numeric', hourCycle: 'h23' }).format(new Date()));
  if (hour < 5) return 'শুভ রাত্রি';
  if (hour < 12) return 'শুভ সকাল';
  if (hour < 16) return 'শুভ দুপুর';
  if (hour < 19) return 'শুভ বিকাল';
  return 'শুভ সন্ধ্যা';
}

export const pct = (score: number, max: number) => (max ? Math.round((score / max) * 100) : 0);

export function Percent({ value }: { value: number }) {
  return <>{bn(value)}%</>;
}

export function Spinner({ label = 'লোড হচ্ছে' }: { label?: string }) {
  return (
    <div className="flex justify-center py-24 text-shonar">
      <span className="h-10 w-10 animate-spin rounded-full border-4 border-shonar/20 border-t-shonar" role="status" aria-label={label} />
    </div>
  );
}

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();

/** Profile picture, or the initials when there is none. */
export function Avatar({ name, photoUrl, size = 'h-11 w-11', text = '' }: { name: string; photoUrl: string | null; size?: string; text?: string }) {
  const [broken, setBroken] = useState(false);
  useEffect(() => setBroken(false), [photoUrl]);
  return photoUrl && !broken ? (
    <img src={photoUrl} alt="" onError={() => setBroken(true)} className={`${size} shrink-0 rounded-full object-cover ring-2 ring-white`} />
  ) : (
    <span className={`${size} ${text} flex shrink-0 items-center justify-center rounded-full bg-shonar font-bold text-white`} aria-hidden="true">
      {initials(name)}
    </span>
  );
}
