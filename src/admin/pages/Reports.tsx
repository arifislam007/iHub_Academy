import { useCallback, useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import { staffApi } from '../api';

type ReportData = {
  from: string;
  to: string;
  money: { total: number; byCourse: { course: string; payments: number; amount: number }[]; byMonth: { month: string; payments: number; amount: number }[]; byChannel: { channel: string; payments: number; amount: number }[] };
  enrollments: { course: string; enrolled: number; withdrawn: number; completed: number }[];
  attendance: { course: string; batch: string; days: number; marks: number; attended: number; absent: number; percent: number | null }[];
  trainers: { trainer: string; classes: number; cancelled: number; hours: number }[];
};

const tk = (n: number) => `৳${Math.round(n).toLocaleString('en-US')}`;
const today = () => new Date(Date.now() + 6 * 3600e3).toISOString().slice(0, 10);
const csvCell = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
const monthLabel = (m: string) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' });

function csv(name: string, head: string[], rows: unknown[][]) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob(['\ufeff' + [head, ...rows].map((r) => r.map(csvCell).join(',')).join('\n')], { type: 'text/csv;charset=utf-8' }));
  a.download = `${name}.csv`;
  a.click();
  URL.revokeObjectURL(a.href);
}

/** Money, enrollments, attendance and trainers' classes for a date range. */
export function Reports({ moneyOnly = false }: { moneyOnly?: boolean }) {
  const [from, setFrom] = useState(`${today().slice(0, 4)}-01-01`);
  const [to, setTo] = useState(today);
  const [data, setData] = useState<ReportData | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      setData(await staffApi<ReportData>(`/api/lms/admin/reports?from=${from}&to=${to}`));
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load the report.');
    }
  }, [from, to]);

  useEffect(() => {
    load();
  }, [load]);

  const max = Math.max(1, ...(data?.money.byMonth.map((m) => m.amount) ?? [1]));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-sm font-semibold">From<input type="date" className="form-field mt-1 w-auto py-2" value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} /></label>
        <label className="text-sm font-semibold">To<input type="date" className="form-field mt-1 w-auto py-2" value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)} /></label>
        <div className="flex gap-1 text-xs">
          {[['This month', `${today().slice(0, 7)}-01`], ['This year', `${today().slice(0, 4)}-01-01`], ['Last 90 days', new Date(Date.now() + 6 * 3600e3 - 89 * 86400e3).toISOString().slice(0, 10)]].map(([l, f]) => (
            <button key={l} type="button" className="rounded-full bg-cream px-3 py-1.5 font-semibold ring-1 ring-ink/10" onClick={() => { setFrom(f); setTo(today()); }}>{l}</button>
          ))}
        </div>
      </div>
      {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      {data && (
        <>
          <section className="rounded-2xl border border-ink/10 bg-white p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-bold">Money received · {tk(data.money.total)}</h2>
              <button type="button" className="brand-button-secondary px-3 py-1.5 text-sm" onClick={() => csv(`money_${from}_${to}`, ['course', 'payments', 'amount'], data.money.byCourse.map((r) => [r.course, r.payments, r.amount]))}><Download className="h-4 w-4" aria-hidden="true" /> CSV</button>
            </div>
            {data.money.byMonth.length > 0 && (
              <div className="mt-4 flex h-40 items-end gap-2" aria-label="Money by month">
                {data.money.byMonth.map((m) => (
                  <div key={m.month} className="flex flex-1 flex-col items-center gap-1" title={`${monthLabel(m.month)}: ${tk(m.amount)}`}>
                    <span className="text-[10px] text-ink/60">{tk(m.amount)}</span>
                    <div className="w-full max-w-12 rounded-t-lg bg-shonar" style={{ height: `${Math.max(4, (m.amount / max) * 110)}px` }} />
                    <span className="text-[10px] text-ink/60">{monthLabel(m.month)}</span>
                  </div>
                ))}
              </div>
            )}
            <div className="mt-4 grid gap-4 md:grid-cols-2">
              <Table head={['Course', 'Payments', 'Amount']} rows={data.money.byCourse.map((r) => [r.course, r.payments, tk(r.amount)])} empty="No payments in this period." />
              <Table head={['Method', 'Payments', 'Amount']} rows={data.money.byChannel.map((r) => [r.channel === 'online' ? 'Online' : r.channel === 'cash' ? 'Cash' : r.channel, r.payments, tk(r.amount)])} empty="—" />
            </div>
          </section>
          {!moneyOnly && (
            <>
              <section className="rounded-2xl border border-ink/10 bg-white p-5">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-lg font-bold">Enrollments</h2>
                  <button type="button" className="brand-button-secondary px-3 py-1.5 text-sm" onClick={() => csv(`enrollments_${from}_${to}`, ['course', 'enrolled', 'completed', 'withdrawn'], data.enrollments.map((r) => [r.course, r.enrolled, r.completed, r.withdrawn]))}><Download className="h-4 w-4" aria-hidden="true" /> CSV</button>
                </div>
                <div className="mt-3"><Table head={['Course', 'New enrollments', 'Completed', 'Withdrawn']} rows={data.enrollments.map((r) => [r.course, r.enrolled, r.completed, r.withdrawn])} empty="No new enrollments in this period." /></div>
              </section>
              <section className="rounded-2xl border border-ink/10 bg-white p-5">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-lg font-bold">Attendance by batch</h2>
                  <button type="button" className="brand-button-secondary px-3 py-1.5 text-sm" onClick={() => csv(`attendance_${from}_${to}`, ['course', 'batch', 'days', 'attended', 'absent', 'percent'], data.attendance.map((r) => [r.course, r.batch, r.days, r.attended, r.absent, r.percent ?? '']))}><Download className="h-4 w-4" aria-hidden="true" /> CSV</button>
                </div>
                <div className="mt-3"><Table head={['Course', 'Batch', 'Days taken', 'Attended', 'Absent', '%']} rows={data.attendance.map((r) => [r.course, r.batch, r.days, r.attended, r.absent, r.percent === null ? '—' : `${r.percent}%`])} empty="No attendance taken in this period." /></div>
              </section>
              <section className="rounded-2xl border border-ink/10 bg-white p-5">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-lg font-bold">Trainers’ classes</h2>
                  <button type="button" className="brand-button-secondary px-3 py-1.5 text-sm" onClick={() => csv(`trainers_${from}_${to}`, ['trainer', 'classes', 'cancelled', 'hours'], data.trainers.map((r) => [r.trainer, r.classes, r.cancelled, r.hours]))}><Download className="h-4 w-4" aria-hidden="true" /> CSV</button>
                </div>
                <div className="mt-3"><Table head={['Trainer', 'Classes', 'Cancelled', 'Hours taught']} rows={data.trainers.map((r) => [r.trainer, r.classes, r.cancelled, r.hours])} empty="No classes in the routine for this period." /></div>
              </section>
            </>
          )}
        </>
      )}
    </div>
  );
}

function Table({ head, rows, empty }: { head: string[]; rows: (string | number)[][]; empty: string }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-ink/10">
      <table className="w-full text-sm">
        <thead className="bg-cream text-left text-xs text-ink/60"><tr>{head.map((h, i) => <th key={h} className={`p-2 ${i ? 'text-right' : ''}`}>{h}</th>)}</tr></thead>
        <tbody className="divide-y divide-ink/5">
          {rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j} className={`p-2 ${j ? 'text-right' : 'font-semibold'}`}>{c}</td>)}</tr>)}
          {!rows.length && <tr><td colSpan={head.length} className="p-4 text-center text-ink/55">{empty}</td></tr>}
        </tbody>
      </table>
    </div>
  );
}
