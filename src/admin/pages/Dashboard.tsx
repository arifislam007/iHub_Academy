import { useEffect, useState } from 'react';
import { MessagesSquare, TrendingUp } from 'lucide-react';
import { ArrowRight, Award, Banknote, BookOpen, CalendarClock, CalendarDays, ClipboardList, ExternalLink, GraduationCap, MapPin, Sparkles, Target, UserCheck, Users, Video } from 'lucide-react';
import { fmtDateTime, staffApi, type StaffUser } from '../api';

type TodayClass = { id: number; courseTitle: string; batch: string; title: string | null; day: number | null; startsAt: string; endsAt: string; mode: 'onsite' | 'online'; room: string | null; meetingUrl: string | null; cancelled: boolean; trainer: string | null };
type MyCourse = { courseId: number; title: string; titleBn: string; slug: string; batch: string; isCurrent: boolean; startDate: string | null; students: number };

type DashboardData = {
  unansweredQuestions?: number;
  /** Only for a course-limited trainer */
  myCourses: MyCourse[] | null;
  todayClasses: TodayClass[];
  batch: string;
  seatsTotal: number;
  batchInfo?: { batchNo: string; startDate: string | null; endDate: string | null; classTime: string; admissionOpen: boolean };
  registrations: { total: number; admitted: number; certificate_paid: number; last24h: number };
  money: { collected: number; online: number; cash: number } | null;
  lms: { enrolled: number; active24h: number; quizzes: number; avg_pct: number | null; certificates: number };
  recentRegistrations: { id: number; name: string; phone: string; admission_paid: boolean; created_at: string }[];
  recentQuizzes: { id: number; score: number; max_score: number; submitted_at: string; day_no: number; quiz_kind: string; name: string }[];
};

const fmtDay = (d: string | null) =>
  d ? new Date(`${d}T00:00:00+06:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Dhaka' }) : '—';

function greeting() {
  const h = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Dhaka', hour: 'numeric', hourCycle: 'h23' }).format(new Date()));
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

export function Dashboard({ user }: { user: StaffUser }) {
  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    staffApi<DashboardData>('/api/staff/dashboard').then(setData).catch((e) => setError(e.message));
  }, []);

  if (error) return <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-4 text-red-800">{error}</p>;
  if (!data) {
    return (
      <div className="flex justify-center py-24">
        <span className="h-10 w-10 animate-spin rounded-full border-4 border-shonar/20 border-t-shonar" role="status" aria-label="Loading" />
      </div>
    );
  }

  // A trainer limited to some courses sees their courses and today's classes, not the free-course batch figures
  if (data.myCourses) {
    return (
      <div className="space-y-6">
        <div className="relative overflow-hidden rounded-[2rem] bg-ink p-6 text-white sm:p-8">
          <div className="pointer-events-none absolute -right-16 -top-16 h-56 w-56 rounded-full bg-shonar/50" aria-hidden="true" />
          <p className="relative flex items-center gap-2 text-white/70"><Sparkles className="h-4 w-4 text-sunrise" aria-hidden="true" />{greeting()},</p>
          <h2 className="relative mt-1 text-2xl font-bold sm:text-3xl">{user.name}</h2>
          <p className="relative mt-2 text-white/70">{data.myCourses.length} batch{data.myCourses.length === 1 ? '' : 'es'} assigned to you · {data.todayClasses.filter((c) => !c.cancelled).length} class(es) today</p>
        </div>
        <TodayClasses classes={data.todayClasses} />
        {!!data.unansweredQuestions && <UnansweredCard n={data.unansweredQuestions} />}
        <section className="rounded-[1.75rem] border border-ink/10 bg-white p-5 sm:p-6">
          <h2 className="mb-4 flex items-center gap-2 text-lg font-bold"><BookOpen className="h-5 w-5 text-shonar" aria-hidden="true" /> My courses</h2>
          {data.myCourses.length === 0 ? (
            <p className="text-sm text-ink/60">Your assigned courses have no batches yet.</p>
          ) : (
            <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
              {data.myCourses.map((c) => (
                <div key={`${c.courseId}-${c.batch}`} className="rounded-2xl border border-ink/10 p-4">
                  <p className="font-semibold">{c.title}</p>
                  <p className="text-xs text-ink/60">Batch {c.batch}{c.isCurrent ? ' · current' : ''}{c.startDate ? ` · starts ${fmtDay(c.startDate)}` : ''}</p>
                  <p className="mt-2 flex items-center gap-1.5 text-sm"><Users className="h-4 w-4 text-shonar" aria-hidden="true" /> {c.students} student{c.students === 1 ? '' : 's'}</p>
                  <div className="mt-3 flex flex-wrap gap-2 text-xs font-semibold">
                    <a href="#students" onClick={() => { try { localStorage.setItem('staff.course', c.slug); } catch { /* private mode */ } }} className="rounded-full bg-mint px-3 py-1 text-shonar">Students & results</a>
                    <a href="#routine" onClick={() => { try { localStorage.setItem('staff.course', c.slug); } catch { /* private mode */ } }} className="rounded-full bg-cream px-3 py-1 text-ink/70 ring-1 ring-ink/10">Routine</a>
                    <a href="#materials" onClick={() => { try { localStorage.setItem('staff.course', c.slug); } catch { /* private mode */ } }} className="rounded-full bg-cream px-3 py-1 text-ink/70 ring-1 ring-ink/10">Materials</a>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    );
  }

  const seatsLeft = Math.max(data.seatsTotal - data.registrations.admitted, 0);
  const seatPct = Math.round((data.registrations.admitted / data.seatsTotal) * 100);
  const isAdmin = user.role === 'admin' || user.role === 'accounts';

  return (
    <div className="space-y-6">
      <div className="relative overflow-hidden rounded-[2rem] bg-ink p-6 text-white sm:p-8">
        <div className="pointer-events-none absolute -right-16 -top-16 h-56 w-56 rounded-full bg-shonar/50" aria-hidden="true" />
        <div className="relative flex flex-col gap-6 md:flex-row md:items-end md:justify-between">
          <div>
            <p className="flex items-center gap-2 text-white/70"><Sparkles className="h-4 w-4 text-sunrise" aria-hidden="true" />{greeting()},</p>
            <h2 className="mt-1 text-2xl font-bold sm:text-3xl">{user.name}</h2>
            <p className="mt-2 text-white/70">
              Current batch <span className="font-semibold text-white">{data.batchInfo ? `#${data.batchInfo.batchNo}` : data.batch}</span>
              {data.batchInfo?.startDate && <> · {fmtDay(data.batchInfo.startDate)} → {fmtDay(data.batchInfo.endDate)}</>} · {data.seatsTotal} seats
              {data.batchInfo && !data.batchInfo.admissionOpen && <span className="ml-2 rounded-full bg-red-500/80 px-2 py-0.5 text-xs text-white">Admission closed</span>}
            </p>
            {user.role === 'admin' && <a href="#batches" className="mt-3 inline-flex text-sm font-semibold text-sunrise hover:underline">Manage batches →</a>}
          </div>
          <div className="w-full max-w-sm">
            <div className="mb-2 flex justify-between text-sm">
              <span className="text-white/70">Seats filled</span>
              <span className="font-semibold">{data.registrations.admitted}/{data.seatsTotal} · {seatsLeft} left</span>
            </div>
            <div className="h-3 overflow-hidden rounded-full bg-white/15">
              <div className="h-full rounded-full bg-sunrise" style={{ width: `${Math.min(seatPct, 100)}%` }} />
            </div>
          </div>
        </div>
      </div>

      {isAdmin && <AllCourses />}

      {user.role !== 'accounts' && <TodayClasses classes={data.todayClasses} />}
      {user.role !== 'accounts' && !!data.unansweredQuestions && <UnansweredCard n={data.unansweredQuestions} />}

      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        <Stat icon={<Users />} label="Registrations" value={data.registrations.total} sub={`${data.registrations.last24h} in the last 24 h`} />
        <Stat icon={<UserCheck />} label="Admitted (fee paid)" value={data.registrations.admitted} sub={`${data.registrations.certificate_paid} paid for certificate`} />
        {isAdmin && data.money ? (
          <Stat icon={<Banknote />} label="Collected" value={`৳${data.money.collected.toLocaleString()}`} sub={`Online ৳${data.money.online.toLocaleString()} · Cash ৳${data.money.cash.toLocaleString()}`} />
        ) : (
          <Stat icon={<GraduationCap />} label="Enrolled in LMS" value={data.lms.enrolled} sub={`${data.lms.active24h} active in 24 h`} />
        )}
        <Stat icon={<Award />} label="Certificates issued" value={data.lms.certificates} sub="this batch" />
      </div>

      <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
        {isAdmin && <Stat icon={<GraduationCap />} label="Enrolled in LMS" value={data.lms.enrolled} sub={`${data.lms.active24h} active in 24 h`} tone="mint" />}
        <Stat icon={<ClipboardList />} label="Quizzes submitted" value={data.lms.quizzes} sub="this batch" tone="mint" />
        <Stat icon={<Target />} label="Average quiz score" value={data.lms.avg_pct === null ? '—' : `${data.lms.avg_pct}%`} sub="all submitted quizzes" tone="mint" />
{user.role !== 'accounts' && (
        <a href="#schedule" className="group flex flex-col justify-between rounded-3xl bg-sunrise p-5 text-ink transition hover:-translate-y-0.5">
          <CalendarDays className="h-6 w-6" aria-hidden="true" />
          <span className="mt-4 flex items-center justify-between font-bold">Open today’s class <ArrowRight className="h-5 w-5 transition-transform group-hover:translate-x-1" aria-hidden="true" /></span>
        </a>
        )}
      </div>

      <div className={`grid gap-6 ${isAdmin ? 'xl:grid-cols-2' : ''}`}>
        {isAdmin && (
          <section className="rounded-[1.75rem] border border-ink/10 bg-white p-5 sm:p-6">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-lg font-bold">Latest registrations</h2>
              <a className="text-sm font-semibold text-shonar hover:underline" href="#registrations">View all</a>
            </div>
            <ul className="divide-y divide-ink/5">
              {data.recentRegistrations.map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-3 py-3">
                  <span className="min-w-0">
                    <span className="block truncate font-semibold">{r.name}</span>
                    <span className="block text-xs text-ink/60">FC-{String(r.id).padStart(5, '0')} · {r.phone} · {fmtDateTime(r.created_at)}</span>
                  </span>
                  <span className={`pill shrink-0 ${r.admission_paid ? 'bg-mint text-shonar' : 'bg-amber-100 text-amber-900'}`}>{r.admission_paid ? 'Paid' : 'Unpaid'}</span>
                </li>
              ))}
              {!data.recentRegistrations.length && <li className="py-6 text-center text-ink/50">No registrations yet.</li>}
            </ul>
          </section>
        )}
        <section className="rounded-[1.75rem] border border-ink/10 bg-white p-5 sm:p-6">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-lg font-bold">Latest quiz results</h2>
            <a className="text-sm font-semibold text-shonar hover:underline" href="#students">All results</a>
          </div>
          <ul className="divide-y divide-ink/5">
            {data.recentQuizzes.map((q) => {
              const pct = q.max_score ? Math.round((q.score / q.max_score) * 100) : 0;
              return (
                <li key={q.id} className="flex items-center justify-between gap-3 py-3">
                  <span className="min-w-0">
                    <span className="block truncate font-semibold">{q.name}</span>
                    <span className="block text-xs text-ink/60">Day {q.day_no}{q.quiz_kind === 'final' ? ' · Final exam' : ''} · {fmtDateTime(q.submitted_at)}</span>
                  </span>
                  <span className={`pill shrink-0 ${pct >= 60 ? 'bg-mint text-shonar' : pct >= 40 ? 'bg-amber-100 text-amber-900' : 'bg-red-50 text-red-700'}`}>
                    {q.score}/{q.max_score}
                  </span>
                </li>
              );
            })}
            {!data.recentQuizzes.length && <li className="py-6 text-center text-ink/50">No quizzes submitted yet in this batch.</li>}
          </ul>
        </section>
      </div>
    </div>
  );
}

function Stat({ icon, label, value, sub, tone = 'white' }: { icon: JSX.Element; label: string; value: string | number; sub?: string; tone?: 'white' | 'mint' }) {
  return (
    <div className={`rounded-3xl border border-ink/10 p-5 ${tone === 'mint' ? 'bg-mint/60' : 'bg-white'}`}>
      <div className="flex items-center gap-2 text-sm text-ink/70">
        <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-mint text-shonar [&>svg]:h-5 [&>svg]:w-5" aria-hidden="true">{icon}</span>
        {label}
      </div>
      <p className="mt-3 truncate text-3xl font-bold">{value}</p>
      {sub && <p className="mt-1 truncate text-xs text-ink/60">{sub}</p>}
    </div>
  );
}

const hm = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Dhaka' });

/** Classes running today (within the staff member's courses). */
function TodayClasses({ classes }: { classes: TodayClass[] }) {
  return (
    <section className="rounded-[1.75rem] border border-ink/10 bg-white p-5 sm:p-6">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="flex items-center gap-2 text-lg font-bold"><CalendarClock className="h-5 w-5 text-shonar" aria-hidden="true" /> Today’s classes</h2>
        <a className="text-sm font-semibold text-shonar hover:underline" href="#routine">Class routine</a>
      </div>
      {classes.length === 0 ? (
        <p className="text-sm text-ink/60">No class in the routine today.</p>
      ) : (
        <ul className="divide-y divide-ink/5">
          {classes.map((c) => (
            <li key={c.id} className={`flex flex-wrap items-center justify-between gap-3 py-3 ${c.cancelled ? 'opacity-60' : ''}`}>
              <span className="min-w-0">
                <span className={`block font-semibold ${c.cancelled ? 'line-through' : ''}`}>{hm(c.startsAt)} – {hm(c.endsAt)} · {c.courseTitle}</span>
                <span className="block text-xs text-ink/60">Batch {c.batch}{c.title ? ` · ${c.title}` : c.day ? ` · Day ${c.day}` : ''}{c.trainer ? ` · ${c.trainer}` : ''}</span>
              </span>
              {c.cancelled ? (
                <span className="pill bg-red-50 text-red-700">Cancelled</span>
              ) : c.mode === 'online' && c.meetingUrl ? (
                <a href={c.meetingUrl} target="_blank" rel="noopener noreferrer" className="pill bg-shonar text-white"><Video className="h-3.5 w-3.5" aria-hidden="true" /> Join <ExternalLink className="h-3 w-3" aria-hidden="true" /></a>
              ) : (
                <span className="pill bg-cream text-ink/70"><MapPin className="h-3.5 w-3.5" aria-hidden="true" /> {c.room || 'At the centre'}</span>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function UnansweredCard({ n }: { n: number }) {
  return (
    <a href="#discussion" className="flex items-center justify-between gap-3 rounded-[1.75rem] border border-sunrise bg-sunrise/15 p-5 hover:bg-sunrise/25">
      <span className="flex items-center gap-3 font-semibold"><MessagesSquare className="h-6 w-6 text-ink" aria-hidden="true" /> {n} student question{n === 1 ? '' : 's'} waiting for an answer</span>
      <ArrowRight className="h-5 w-5" aria-hidden="true" />
    </a>
  );
}

type Overview = {
  counts: { students: number; active_enrollments: number; trainers: number; courses: number; current_batches: number; certificates: number };
  revenue: { total: number; this_month: number; last_month: number };
  monthly: { month: string; amount: number }[];
};

/** Every course at a glance: people, courses and money received (last 12 months). */
function AllCourses() {
  const [o, setO] = useState<Overview | null>(null);
  useEffect(() => {
    staffApi<Overview>('/api/lms/admin/overview-stats').then(setO).catch(() => setO(null));
  }, []);
  if (!o) return null;
  const max = Math.max(1, ...o.monthly.map((m) => m.amount));
  const tk = (n: number) => `৳${Math.round(n).toLocaleString('en-US')}`;
  return (
    <section className="rounded-[1.75rem] border border-ink/10 bg-white p-5 sm:p-6">
      <div className="mb-4 flex items-center justify-between">
        <h2 className="flex items-center gap-2 text-lg font-bold"><TrendingUp className="h-5 w-5 text-shonar" aria-hidden="true" /> All courses</h2>
        <a className="text-sm font-semibold text-shonar hover:underline" href="#reports">Reports</a>
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-6">
        {[
          ['Students', o.counts.students], ['In a course now', o.counts.active_enrollments], ['Trainers', o.counts.trainers],
          ['Published courses', o.counts.courses], ['This month', tk(o.revenue.this_month)], ['Total received', tk(o.revenue.total)],
        ].map(([l, v]) => (
          <div key={l as string} className="rounded-2xl bg-cream p-3"><p className="text-xs text-ink/60">{l}</p><p className="text-xl font-bold">{v}</p></div>
        ))}
      </div>
      <div className="mt-4 flex h-28 items-end gap-1.5" aria-label="Money received per month, last 12 months">
        {o.monthly.map((m) => (
          <div key={m.month} className="flex flex-1 flex-col items-center gap-1" title={`${m.month}: ${tk(m.amount)}`}>
            <div className="w-full rounded-t-md bg-shonar/80" style={{ height: `${Math.max(3, (m.amount / max) * 90)}px` }} />
            <span className="text-[9px] text-ink/50">{m.month.slice(5)}</span>
          </div>
        ))}
      </div>
      <p className="mt-1 text-xs text-ink/50">Money received per month (last 12 months) · last month {tk(o.revenue.last_month)}</p>
    </section>
  );
}
