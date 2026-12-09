import { useEffect, useState } from 'react';
import { ArrowRight, Award, Banknote, CalendarDays, ClipboardList, GraduationCap, Sparkles, Target, UserCheck, Users } from 'lucide-react';
import { fmtDateTime, staffApi, type StaffUser } from '../api';

type DashboardData = {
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

  const seatsLeft = Math.max(data.seatsTotal - data.registrations.admitted, 0);
  const seatPct = Math.round((data.registrations.admitted / data.seatsTotal) * 100);
  const isAdmin = user.role === 'admin';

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
            {isAdmin && <a href="#batches" className="mt-3 inline-flex text-sm font-semibold text-sunrise hover:underline">Manage batches →</a>}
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
        <a href="#schedule" className="group flex flex-col justify-between rounded-3xl bg-sunrise p-5 text-ink transition hover:-translate-y-0.5">
          <CalendarDays className="h-6 w-6" aria-hidden="true" />
          <span className="mt-4 flex items-center justify-between font-bold">Open today’s class <ArrowRight className="h-5 w-5 transition-transform group-hover:translate-x-1" aria-hidden="true" /></span>
        </a>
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
