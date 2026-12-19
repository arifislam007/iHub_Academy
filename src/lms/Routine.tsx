import { useEffect, useMemo, useState } from 'react';
import { CalendarClock, MapPin, UserRound, Video, XCircle } from 'lucide-react';
import { api, ApiError, bn, type ClassSession } from './api';
import { Spinner } from './ui';

const BN_DAYS = ['রবিবার', 'সোমবার', 'মঙ্গলবার', 'বুধবার', 'বৃহস্পতিবার', 'শুক্রবার', 'শনিবার'];
const BN_MONTHS = ['জানুয়ারি', 'ফেব্রুয়ারি', 'মার্চ', 'এপ্রিল', 'মে', 'জুন', 'জুলাই', 'আগস্ট', 'সেপ্টেম্বর', 'অক্টোবর', 'নভেম্বর', 'ডিসেম্বর'];
const DHAKA = 6 * 3600e3;

/** "YYYY-MM-DD" of a moment, in Bangladesh time */
export const bdDate = (iso: string | Date) => new Date(new Date(iso).getTime() + DHAKA).toISOString().slice(0, 10);

export function bnDayLabel(date: string) {
  const d = new Date(`${date}T00:00:00Z`);
  const today = bdDate(new Date());
  const tomorrow = bdDate(new Date(Date.now() + 86400e3));
  const prefix = date === today ? 'আজ · ' : date === tomorrow ? 'আগামীকাল · ' : '';
  return `${prefix}${BN_DAYS[d.getUTCDay()]}, ${bn(d.getUTCDate())} ${BN_MONTHS[d.getUTCMonth()]}`;
}

/** 18:30 → সন্ধ্যা ৬:৩০ */
export function bnTime(iso: string) {
  const d = new Date(new Date(iso).getTime() + DHAKA);
  const h = d.getUTCHours();
  const m = d.getUTCMinutes();
  const part = h < 5 ? 'রাত' : h < 12 ? 'সকাল' : h < 15 ? 'দুপুর' : h < 18 ? 'বিকেল' : h < 20 ? 'সন্ধ্যা' : 'রাত';
  return `${part} ${bn(((h + 11) % 12) + 1)}:${bn(String(m).padStart(2, '0'))}`;
}

/** Online class link opens 15 minutes before the start, until the end. */
export function joinState(s: ClassSession, now = Date.now()) {
  const start = new Date(s.startsAt).getTime();
  const end = new Date(s.endsAt).getTime();
  if (s.cancelled || s.mode !== 'online' || !s.meetingUrl) return 'none' as const;
  if (now > end) return 'ended' as const;
  if (now >= start - 15 * 60e3) return 'open' as const;
  return 'later' as const;
}

/** One class row (used by the routine page and the dashboard card). */
export function ClassRow({ s, showCourse = true }: { s: ClassSession; showCourse?: boolean }) {
  const join = joinState(s);
  return (
    <div className={`flex flex-col gap-3 rounded-2xl border p-4 sm:flex-row sm:items-center ${s.cancelled ? 'border-red-200 bg-red-50/60' : 'border-ink/10 bg-white'}`}>
      <div className="w-36 shrink-0">
        <p className={`font-bold ${s.cancelled ? 'text-ink/50 line-through' : 'text-shonar'}`}>{bnTime(s.startsAt)}</p>
        <p className="text-xs text-ink/55">শেষ {bnTime(s.endsAt)}</p>
      </div>
      <div className="min-w-0 flex-1">
        {showCourse && <p className="truncate font-semibold">{s.courseTitleBn || s.courseTitle}</p>}
        <p className="text-sm text-ink/70">{s.title || (s.day ? `দিন ${bn(s.day)}${s.dayTitle ? ` · ${s.dayTitle}` : ''}` : 'ক্লাস')}</p>
        <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink/60">
          <span className="flex items-center gap-1">
            {s.mode === 'online' ? <Video className="h-3.5 w-3.5 text-shonar" aria-hidden="true" /> : <MapPin className="h-3.5 w-3.5 text-shonar" aria-hidden="true" />}
            {s.mode === 'online' ? 'অনলাইন ক্লাস' : s.room ? `সেন্টারে · ${s.room}` : 'সেন্টারে'}
          </span>
          {s.trainer && <span className="flex items-center gap-1"><UserRound className="h-3.5 w-3.5" aria-hidden="true" /> {s.trainer}</span>}
        </p>
        {s.note && <p className="mt-1 text-xs text-ink/70">{s.note}</p>}
      </div>
      <div className="shrink-0">
        {s.cancelled ? (
          <span className="pill bg-red-100 text-red-700"><XCircle className="h-4 w-4" aria-hidden="true" /> বাতিল</span>
        ) : join === 'open' ? (
          <a href={s.meetingUrl!} target="_blank" rel="noopener noreferrer" className="brand-button-green px-5 py-2 text-sm"><Video className="h-4 w-4" aria-hidden="true" /> ক্লাসে যোগ দিন</a>
        ) : join === 'later' ? (
          <span className="text-xs text-ink/55">শুরুর ১৫ মিনিট আগে লিংক খুলবে</span>
        ) : null}
      </div>
    </div>
  );
}

/** "ক্লাস রুটিন": the student's classes for the next 30 days. */
export function Routine() {
  const [sessions, setSessions] = useState<ClassSession[] | null>(null);
  const [error, setError] = useState('');
  const [, tick] = useState(0);

  useEffect(() => {
    api<{ sessions: ClassSession[] }>('/me/routine')
      .then((r) => setSessions(r.sessions))
      .catch((e) => setError(e instanceof ApiError ? e.message : 'রুটিন লোড করা যায়নি।'));
    // Re-check every minute so the "join" button appears on time
    const t = window.setInterval(() => tick((n) => n + 1), 60e3);
    return () => window.clearInterval(t);
  }, []);

  const byDate = useMemo(() => {
    const map = new Map<string, ClassSession[]>();
    for (const s of (sessions ?? []).filter((x) => new Date(x.endsAt).getTime() > Date.now() - 3600e3)) {
      const d = bdDate(s.startsAt);
      (map.get(d) ?? map.set(d, []).get(d)!).push(s);
    }
    return [...map.entries()];
  }, [sessions]);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="flex items-center gap-3 text-2xl font-bold sm:text-3xl"><CalendarClock className="h-7 w-7 text-shonar" aria-hidden="true" /> ক্লাস রুটিন</h1>
        <p className="mt-2 text-ink/70">আগামী ৩০ দিনের ক্লাস — সময়, জায়গা ও অনলাইন ক্লাসের লিংক।</p>
      </div>
      {error && <p role="alert" className="rounded-2xl bg-red-50 p-4 text-red-800">{error}</p>}
      {!sessions && !error && <Spinner />}
      {sessions && byDate.length === 0 && (
        <p className="surface-card p-8 text-center text-ink/70">এই মুহূর্তে রুটিনে কোনো ক্লাস নেই। ক্লাসের সময় জানতে সেন্টারে যোগাযোগ করুন।</p>
      )}
      {byDate.map(([date, list]) => (
        <section key={date}>
          <h2 className="mb-2 text-lg font-bold">{bnDayLabel(date)}</h2>
          <div className="space-y-2">
            {list.map((s) => <ClassRow key={s.id} s={s} />)}
          </div>
        </section>
      ))}
    </div>
  );
}
