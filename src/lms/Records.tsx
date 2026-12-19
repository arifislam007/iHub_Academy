import { useEffect, useState } from 'react';
import { CalendarCheck, FileText, Receipt, Wallet } from 'lucide-react';
import { api, ApiError, bn, type AttendanceStatus, type AttendanceSummary, type Payments } from './api';
import { Spinner } from './ui';
import { bnDay } from './Notices';

const ST: Record<AttendanceStatus, [string, string]> = {
  present: ['উপস্থিত', 'bg-shonar text-white'],
  late: ['দেরিতে', 'bg-sunrise text-ink'],
  absent: ['অনুপস্থিত', 'bg-red-600 text-white'],
  excused: ['ছুটি', 'bg-sky-600 text-white'],
};
const tk = (n: number) => `৳${bn(n.toLocaleString('en-US'))}`;
const pctTone = (p: number | null) => (p === null ? 'text-ink/40' : p >= 75 ? 'text-shonar' : p >= 50 ? 'text-amber-700' : 'text-red-700');

type CourseAttendance = { enrollmentId: number; course: { title: string; titleBn: string }; batch: string; records: { date: string; status: AttendanceStatus; note: string | null }[]; summary: AttendanceSummary };

/** Attendance per course: percentage, counts and the latest days. */
export function AttendanceSection() {
  const [courses, setCourses] = useState<CourseAttendance[] | null>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<number | null>(null);

  useEffect(() => {
    api<{ courses: CourseAttendance[] }>('/me/attendance')
      .then((r) => setCourses(r.courses))
      .catch((e) => setError(e instanceof ApiError ? e.message : 'উপস্থিতি লোড করা যায়নি।'));
  }, []);

  if (courses && courses.length === 0) return null;
  return (
    <section className="surface-card overflow-hidden">
      <h2 className="flex items-center gap-2 border-b border-ink/10 p-6 text-xl font-bold"><CalendarCheck className="h-5 w-5 text-shonar" aria-hidden="true" /> উপস্থিতি</h2>
      {error && <p role="alert" className="m-6 rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      {!courses && !error && <div className="p-6"><Spinner /></div>}
      <ul className="divide-y divide-ink/5">
        {courses?.map((c) => {
          const s = c.summary;
          const shown = open === c.enrollmentId ? c.records : c.records.slice(0, 7);
          return (
            <li key={c.enrollmentId} className="p-6">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <div>
                  <p className="font-semibold">{c.course.titleBn || c.course.title}</p>
                  <p className="text-xs text-ink/60">ব্যাচ {bn(c.batch)}</p>
                </div>
                <p className={`text-3xl font-bold ${pctTone(s.percent)}`}>{s.percent === null ? '—' : `${bn(s.percent)}%`}</p>
              </div>
              <p className="mt-2 text-sm text-ink/70">
                উপস্থিত {bn(s.present)} · দেরিতে {bn(s.late)} · অনুপস্থিত {bn(s.absent)}{s.excused ? ` · ছুটি ${bn(s.excused)}` : ''}
              </p>
              {s.percent !== null && s.percent < 75 && <p className="mt-2 rounded-xl bg-amber-50 p-2 text-sm text-amber-900">উপস্থিতি ৭৫%-এর নিচে — নিয়মিত ক্লাসে আসার চেষ্টা করুন।</p>}
              {c.records.length === 0 ? (
                <p className="mt-3 text-sm text-ink/55">এখনো কোনো উপস্থিতি নেওয়া হয়নি।</p>
              ) : (
                <>
                  <ul className="mt-3 flex flex-wrap gap-2">
                    {shown.map((r) => (
                      <li key={r.date} className="flex items-center gap-1.5 rounded-full bg-cream px-2 py-1 text-xs" title={r.note ?? undefined}>
                        <span className="text-ink/70">{bnDay(`${r.date}T06:00:00Z`)}</span>
                        <span className={`rounded-full px-2 py-0.5 font-semibold ${ST[r.status][1]}`}>{ST[r.status][0]}</span>
                      </li>
                    ))}
                  </ul>
                  {c.records.length > 7 && (
                    <button type="button" className="mt-2 text-sm font-semibold text-shonar underline" onClick={() => setOpen(open === c.enrollmentId ? null : c.enrollmentId)}>
                      {open === c.enrollmentId ? 'কম দেখান' : `সব দেখুন (${bn(c.records.length)} দিন)`}
                    </button>
                  )}
                </>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const PAY_STATUS: Record<string, [string, string]> = {
  paid: ['পরিশোধিত', 'bg-mint text-shonar'],
  pending: ['যাচাই হচ্ছে', 'bg-amber-100 text-amber-900'],
  failed: ['সম্পন্ন হয়নি', 'bg-red-50 text-red-700'],
  cancelled: ['বাতিল', 'bg-ink/10 text-ink/60'],
};
const CHANNEL: Record<string, string> = { online: 'অনলাইন', cash: 'নগদ (সেন্টারে)', free: 'ফ্রি' };

/** What the student has paid, and what is still due. */
export function PaymentsSection() {
  const [data, setData] = useState<Payments | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api<Payments>('/me/payments')
      .then(setData)
      .catch((e) => setError(e instanceof ApiError ? e.message : 'পেমেন্টের তথ্য লোড করা যায়নি।'));
  }, []);

  return (
    <section className="surface-card overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-ink/10 p-6">
        <h2 className="flex items-center gap-2 text-xl font-bold"><Receipt className="h-5 w-5 text-shonar" aria-hidden="true" /> পেমেন্ট ইতিহাস</h2>
        {data && <p className="text-sm text-ink/70">মোট পরিশোধ <b className="text-shonar">{tk(data.paidTotal)}</b>{data.dueTotal > 0 && <> · বাকি <b className="text-red-700">{tk(data.dueTotal)}</b></>}</p>}
      </div>
      {error && <p role="alert" className="m-6 rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      {!data && !error && <div className="p-6"><Spinner /></div>}
      {data && data.dues.length > 0 && (
        <div className="border-b border-ink/10 bg-sunrise/10 p-6">
          <h3 className="flex items-center gap-2 font-bold"><Wallet className="h-4 w-4" aria-hidden="true" /> বাকি আছে</h3>
          <ul className="mt-3 space-y-2">
            {data.dues.map((d) => (
              <li key={`${d.ref}-${d.what}`} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-white p-3 text-sm ring-1 ring-sunrise/50">
                <span className="min-w-0">
                  <span className="block font-semibold">{d.course} — {d.what}</span>
                  <span className="block text-xs text-ink/60">ব্যাচ {bn(d.batch)} · নম্বর {d.ref}</span>
                </span>
                <span className="font-bold text-red-700">{tk(d.amount)}</span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-xs text-ink/60">সেন্টারে পরিশোধ করুন — পরিশোধের সময় নম্বরটি বলুন।</p>
        </div>
      )}
      {data && data.history.length === 0 && <p className="p-6 text-sm text-ink/60">এখনো কোনো পেমেন্ট নেই।</p>}
      {data && data.history.length > 0 && (
        <ul className="divide-y divide-ink/5">
          {data.history.map((h) => (
            <li key={`${h.ref}-${h.what}`} className="flex flex-col gap-1 px-6 py-4 sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="font-semibold">{h.course} — {h.what}</p>
                <p className="text-xs text-ink/60">
                  {bnDay(h.date)} · {CHANNEL[h.channel] ?? h.channel}{h.method && h.channel === 'online' ? ` (${h.method})` : ''} · নম্বর {h.ref}
                  {h.coupon ? ` · কুপন ${h.coupon}` : ''}
                </p>
              </div>
              <div className="flex items-center gap-2 sm:flex-col sm:items-end">
                <span className="font-bold">{tk(h.amount)}</span>
                <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${PAY_STATUS[h.status]?.[1] ?? ''}`}>{PAY_STATUS[h.status]?.[0] ?? h.status}</span>
                {h.receiptKey && (
                  <a href={`#/receipt/${h.receiptKey}`} className="inline-flex items-center gap-1 text-xs font-semibold text-shonar hover:underline">
                    <FileText className="h-3.5 w-3.5" aria-hidden="true" /> রসিদ দেখুন
                  </a>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
