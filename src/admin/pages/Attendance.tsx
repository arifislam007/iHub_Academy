import { useCallback, useEffect, useMemo, useState } from 'react';
import { CheckCheck, ChevronLeft, ChevronRight, Download, Loader2, Save } from 'lucide-react';
import { staffApi } from '../api';
import { CoursePicker, useCourses } from '../courses';

type Status = 'present' | 'late' | 'absent' | 'excused';
type Summary = { present: number; late: number; absent: number; excused: number; total: number; percent: number | null };
type Student = { enrollmentId: number; name: string; phone: string; status: Status | null; note: string | null; markedBy: string | null; overall: Summary };
type Day = { date: string; sessions: { id: number; title: string | null; startsAt: string; endsAt: string; mode: string; room: string | null; cancelled: boolean }[]; students: Student[] };
type Report = { dates: string[]; students: (Summary & { enrollmentId: number; name: string; phone: string; marks: Record<string, Status> })[]; days: (Summary & { date: string })[] };

const STATUS: { key: Status; label: string; short: string; on: string }[] = [
  { key: 'present', label: 'Present', short: 'P', on: 'bg-shonar text-white border-shonar' },
  { key: 'late', label: 'Late', short: 'L', on: 'bg-sunrise text-ink border-sunrise' },
  { key: 'absent', label: 'Absent', short: 'A', on: 'bg-red-600 text-white border-red-600' },
  { key: 'excused', label: 'Excused', short: 'E', on: 'bg-sky-600 text-white border-sky-600' },
];
const today = () => new Date(Date.now() + 6 * 3600e3).toISOString().slice(0, 10);
const shift = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400e3).toISOString().slice(0, 10);
const label = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const hm = (iso: string) => new Date(iso).toLocaleTimeString('en-GB', { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Dhaka' });
const pctTone = (p: number | null) => (p === null ? 'text-ink/40' : p >= 75 ? 'text-shonar' : p >= 50 ? 'text-amber-700' : 'text-red-700');
const csvCell = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;

/** Take attendance for one batch and day, and see the batch report. */
export function Attendance() {
  const { courses, course, slug, setSlug, error: coursesError } = useCourses();
  const [batches, setBatches] = useState<string[]>([]);
  const [batch, setBatch] = useState('');
  const [date, setDate] = useState(today);
  const [tab, setTab] = useState<'day' | 'report'>('day');
  const [day, setDay] = useState<Day | null>(null);
  const [draft, setDraft] = useState<Record<number, { status: Status | null; note: string }>>({});
  const [sessionId, setSessionId] = useState<number | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    if (!course) return;
    staffApi<{ batches: { batch: string; is_current: boolean }[] }>(`/api/lms/admin/courses/${course.id}`)
      .then((r) => {
        setBatches(r.batches.map((b) => b.batch));
        setBatch((cur) => (r.batches.some((b) => b.batch === cur) ? cur : r.batches.find((b) => b.is_current)?.batch ?? r.batches[0]?.batch ?? ''));
      })
      .catch((e) => setError(e instanceof Error ? e.message : 'Could not load the course.'));
  }, [course]);

  const loadDay = useCallback(async () => {
    if (!course || !batch) return;
    setError('');
    try {
      const r = await staffApi<Day>(`/api/lms/admin/attendance?course=${course.id}&batch=${encodeURIComponent(batch)}&date=${date}`);
      setDay(r);
      setDraft(Object.fromEntries(r.students.map((s) => [s.enrollmentId, { status: s.status, note: s.note ?? '' }])));
      setSessionId(r.sessions.find((s) => !s.cancelled)?.id ?? null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load attendance.');
    }
  }, [course, batch, date]);

  const loadReport = useCallback(async () => {
    if (!course || !batch) return;
    try {
      setReport(await staffApi<Report>(`/api/lms/admin/attendance/report?course=${course.id}&batch=${encodeURIComponent(batch)}`));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load the report.');
    }
  }, [course, batch]);

  useEffect(() => {
    if (tab === 'day') loadDay();
    else loadReport();
  }, [tab, loadDay, loadReport]);

  const changed = useMemo(
    () => (day ? day.students.filter((s) => (draft[s.enrollmentId]?.status ?? null) !== s.status || (draft[s.enrollmentId]?.note ?? '') !== (s.note ?? '')) : []),
    [day, draft]
  );

  const set = (id: number, patch: Partial<{ status: Status | null; note: string }>) => setDraft((d) => ({ ...d, [id]: { status: d[id]?.status ?? null, note: d[id]?.note ?? '', ...patch } }));

  const allPresent = () => day && setDraft((d) => Object.fromEntries(day.students.map((s) => [s.enrollmentId, { status: d[s.enrollmentId]?.status ?? 'present', note: d[s.enrollmentId]?.note ?? '' }])));

  const save = async () => {
    if (!course || !day || !changed.length) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const r = await staffApi<{ saved: number; removed: number }>('/api/lms/admin/attendance', {
        method: 'PUT',
        body: { course: course.id, batch, date, sessionId, marks: changed.map((s) => ({ enrollmentId: s.enrollmentId, status: draft[s.enrollmentId]?.status ?? null, note: draft[s.enrollmentId]?.note ?? '' })) },
      });
      setNotice(`Saved ${r.saved} mark(s)${r.removed ? `, cleared ${r.removed}` : ''} for ${label(date)}.`);
      await loadDay();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save.');
    } finally {
      setBusy(false);
    }
  };

  const downloadCsv = () => {
    if (!report || !course) return;
    const head = ['name', 'phone', ...report.dates, 'present', 'late', 'absent', 'excused', 'percent'];
    const lines = [head.map(csvCell).join(',')];
    for (const s of report.students) lines.push([s.name, s.phone, ...report.dates.map((d) => s.marks[d] ?? ''), s.present, s.late, s.absent, s.excused, s.percent ?? ''].map(csvCell).join(','));
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8' }));
    a.download = `attendance_${course.slug}_${batch}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const counts = useMemo(() => {
    const c = { present: 0, late: 0, absent: 0, excused: 0, unmarked: 0 };
    for (const s of day?.students ?? []) {
      const st = draft[s.enrollmentId]?.status;
      if (st) c[st] += 1;
      else c.unmarked += 1;
    }
    return c;
  }, [day, draft]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end gap-3">
        <CoursePicker courses={courses} slug={slug} onChange={setSlug} />
        <label className="text-sm font-semibold">
          Batch
          <select className="form-field mt-1 w-auto py-2" value={batch} onChange={(e) => setBatch(e.target.value)} disabled={!batches.length}>
            {!batches.length && <option value="">No batches</option>}
            {batches.map((b) => <option key={b} value={b}>{b}</option>)}
          </select>
        </label>
        <div className="inline-flex rounded-full bg-cream p-1 ring-1 ring-ink/10" role="tablist">
          {(['day', 'report'] as const).map((t) => (
            <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={`rounded-full px-4 py-1.5 text-sm font-semibold ${tab === t ? 'bg-shonar text-white' : 'text-ink/70'}`}>
              {t === 'day' ? 'Take attendance' : 'Batch report'}
            </button>
          ))}
        </div>
      </div>

      {(error || coursesError) && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error || coursesError}</p>}
      {notice && <p role="status" className="rounded-xl border border-shonar/30 bg-mint p-3 text-sm">{notice}</p>}

      {tab === 'day' ? (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" className="brand-button-secondary px-3 py-2" onClick={() => setDate(shift(date, -1))} aria-label="Previous day"><ChevronLeft className="h-4 w-4" /></button>
            <input type="date" className="form-field w-auto py-2" value={date} max={today()} onChange={(e) => e.target.value && setDate(e.target.value)} aria-label="Date" />
            <button type="button" className="brand-button-secondary px-3 py-2" onClick={() => setDate(shift(date, 1))} disabled={date >= today()} aria-label="Next day"><ChevronRight className="h-4 w-4" /></button>
            {date !== today() && <button type="button" className="text-sm font-semibold text-shonar underline" onClick={() => setDate(today())}>Today</button>}
            {day && day.sessions.length > 0 && (
              <label className="ml-2 text-sm">
                Class
                <select className="form-field ml-2 w-auto py-1.5 text-sm" value={sessionId ?? ''} onChange={(e) => setSessionId(e.target.value ? Number(e.target.value) : null)}>
                  <option value="">—</option>
                  {day.sessions.map((s) => <option key={s.id} value={s.id}>{hm(s.startsAt)}–{hm(s.endsAt)}{s.title ? ` · ${s.title}` : ''}{s.cancelled ? ' (cancelled)' : ''}</option>)}
                </select>
              </label>
            )}
            {day && day.sessions.length === 0 && <span className="text-xs text-ink/50">No class in the routine on this day</span>}
          </div>

          {day && (
            <div className="rounded-2xl border border-ink/10">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-ink/10 p-3">
                <p className="text-sm text-ink/70">
                  {day.students.length} student(s) · <span className="text-shonar">{counts.present} present</span> · {counts.late} late · <span className="text-red-700">{counts.absent} absent</span> · {counts.excused} excused{counts.unmarked ? ` · ${counts.unmarked} not marked` : ''}
                </p>
                <div className="flex gap-2">
                  <button type="button" className="brand-button-secondary px-3 py-1.5 text-sm" onClick={allPresent} disabled={!day.students.length}>
                    <CheckCheck className="h-4 w-4" aria-hidden="true" /> Mark the rest present
                  </button>
                  <button type="button" className="brand-button-green px-4 py-1.5 text-sm" onClick={save} disabled={busy || !changed.length}>
                    {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Save className="h-4 w-4" aria-hidden="true" />} Save{changed.length ? ` (${changed.length})` : ''}
                  </button>
                </div>
              </div>
              {day.students.length === 0 ? (
                <p className="p-6 text-center text-sm text-ink/60">No students in this batch yet.</p>
              ) : (
                <ul className="divide-y divide-ink/5">
                  {day.students.map((s) => {
                    const d = draft[s.enrollmentId] ?? { status: null, note: '' };
                    return (
                      <li key={s.enrollmentId} className="flex flex-col gap-2 p-3 md:flex-row md:items-center">
                        <div className="min-w-0 md:w-56">
                          <p className="truncate font-semibold">{s.name}</p>
                          <p className="text-xs text-ink/55">{s.phone} · <span className={pctTone(s.overall.percent)}>{s.overall.percent === null ? 'no marks yet' : `${s.overall.percent}% overall`}</span></p>
                        </div>
                        <div className="flex gap-1.5" role="radiogroup" aria-label={`Attendance of ${s.name}`}>
                          {STATUS.map((o) => (
                            <button key={o.key} type="button" role="radio" aria-checked={d.status === o.key} title={o.label}
                              onClick={() => set(s.enrollmentId, { status: d.status === o.key ? null : o.key })}
                              className={`h-9 min-w-9 rounded-xl border px-2 text-sm font-bold transition-colors ${d.status === o.key ? o.on : 'border-ink/15 bg-white text-ink/60 hover:border-ink/30'}`}>
                              <span className="sm:hidden">{o.short}</span><span className="hidden sm:inline">{o.label}</span>
                            </button>
                          ))}
                        </div>
                        <input className="form-field py-1.5 text-sm md:flex-1" placeholder="Note (optional)" maxLength={200} value={d.note} onChange={(e) => set(s.enrollmentId, { note: e.target.value })} aria-label={`Note for ${s.name}`} />
                        {s.markedBy && <span className="text-xs text-ink/45 md:w-32">by {s.markedBy}</span>}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}
        </>
      ) : report ? (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm text-ink/70">{report.dates.length} day(s) recorded · present and late count as attended; excused days are left out of the %.</p>
            <button type="button" className="brand-button-secondary px-4 py-2 text-sm" onClick={downloadCsv} disabled={!report.students.length}><Download className="h-4 w-4" aria-hidden="true" /> CSV</button>
          </div>
          <div className="overflow-x-auto rounded-2xl border border-ink/10">
            <table className="w-full min-w-[640px] text-sm">
              <thead className="bg-cream text-left text-xs text-ink/60">
                <tr>
                  <th className="sticky left-0 bg-cream p-2">Student</th>
                  {report.dates.map((d) => <th key={d} className="p-2 text-center font-semibold">{label(d)}</th>)}
                  <th className="p-2 text-center">P</th><th className="p-2 text-center">L</th><th className="p-2 text-center">A</th><th className="p-2 text-center">E</th><th className="p-2 text-right">%</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-ink/5">
                {report.students.map((s) => (
                  <tr key={s.enrollmentId}>
                    <td className="sticky left-0 bg-white p-2 font-semibold">{s.name}</td>
                    {report.dates.map((d) => {
                      const st = STATUS.find((o) => o.key === s.marks[d]);
                      return <td key={d} className="p-1 text-center">{st ? <span className={`inline-flex h-7 w-7 items-center justify-center rounded-lg text-xs font-bold ${st.on}`}>{st.short}</span> : <span className="text-ink/25">·</span>}</td>;
                    })}
                    <td className="p-2 text-center">{s.present}</td><td className="p-2 text-center">{s.late}</td><td className="p-2 text-center">{s.absent}</td><td className="p-2 text-center">{s.excused}</td>
                    <td className={`p-2 text-right font-bold ${pctTone(s.percent)}`}>{s.percent === null ? '—' : `${s.percent}%`}</td>
                  </tr>
                ))}
                {!report.students.length && <tr><td colSpan={report.dates.length + 6} className="p-6 text-center text-ink/60">No students in this batch yet.</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
    </div>
  );
}
