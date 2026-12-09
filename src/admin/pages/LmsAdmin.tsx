import { useCallback, useEffect, useMemo, useState } from 'react';
import { verifyLink } from '../../app/lib/freeCourse';
import { staffApi } from '../api';

type Module = {
  id: number;
  day_no: number;
  title_bn: string;
  title_en: string;
  quiz_kind: 'daily' | 'final';
  quiz_questions: number;
  quiz_minutes: number;
  unlocked: boolean;
  quiz_opens_at: string | null;
  quiz_closes_at: string | null;
  slide_count: number;
  progress_total: number;
};

type AttemptCell = {
  id: number;
  module_id: number;
  score: number | null;
  max_score: number;
  submitted_at: string | null;
  deadline_at: string;
  auto_submitted: boolean;
  tab_switches: number;
};

type StudentRow = {
  registration_id: number;
  reg_no: string;
  name: string;
  phone: string;
  admission_paid: boolean;
  certificate_paid: boolean;
  wants_certificate: boolean;
  enrollment_id: number | null;
  status: 'active' | 'suspended' | 'completed' | null;
  approved_at: string | null;
  student_id: number | null;
  has_pin: boolean | null;
  locked_until: string | null;
  last_seen_at: string | null;
  certificate_no: string | null;
  certificate_revoked: boolean | null;
  attempts: Record<string, AttemptCell>;
  progress: Record<string, number>;
  approved_by: string | null;
  marks: { dailyScore: number; dailyMax: number; dailyScaled: number; finalScore: number | null; finalScaled: number | null };
};

type Overview = {
  course: { slug: string; title: string };
  batch: string;
  batches: string[];
  rules: { dailyQuizzes: number; finalExam: number };
  modules: Module[];
  students: StudentRow[];
};

type IssuedPin = { name: string; phone: string; regNo?: string; pin: string };

/** ISO -> value for <input type="datetime-local"> in the browser's timezone */
function toLocalInput(iso: string | null) {
  if (!iso) return '';
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

const fmt = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('en-GB', { timeZone: 'Asia/Dhaka', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—';

function pinMessage(p: IssuedPin) {
  return [
    `আসসালামু আলাইকুম ${p.name},`,
    'সম্ভাবনা ইনোভেশন হাবের লার্নিং পোর্টালে আপনার লগইন তথ্য:',
    `লিংক: ${window.location.origin}/learn/`,
    `মোবাইল: ${p.phone}`,
    `PIN: ${p.pin}`,
    'PIN কাউকে দেবেন না। লগইন করে প্রোফাইল থেকে PIN পরিবর্তন করতে পারবেন।',
  ].join('\n');
}

function csvCell(v: unknown) {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function LmsAdmin({ view }: { view: 'schedule' | 'students' }) {
  const [data, setData] = useState<Overview | null>(null);
  const [batch, setBatch] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [pins, setPins] = useState<IssuedPin[]>([]);
  const [drafts, setDrafts] = useState<Record<number, { unlocked: boolean; opens: string; closes: string }>>({});

  const call = useCallback(
    (path: string, init: { method?: string; body?: unknown } = {}) => staffApi<any>(`/api/lms/admin${path}`, init), // eslint-disable-line @typescript-eslint/no-explicit-any
    []
  );

  const load = useCallback(async () => {
    setBusy(true);
    setError('');
    try {
      const out: Overview = await call(`/overview${batch ? `?batch=${encodeURIComponent(batch)}` : ''}`);
      setData(out);
      setDrafts(
        Object.fromEntries(
          out.modules.map((m) => [m.id, { unlocked: m.unlocked, opens: toLocalInput(m.quiz_opens_at), closes: toLocalInput(m.quiz_closes_at) }])
        )
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load');
    } finally {
      setBusy(false);
    }
  }, [call, batch]);

  useEffect(() => {
    load();
  }, [load]);

  const run = async (action: () => Promise<string | void>) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const msg = await action();
      if (msg) setNotice(msg);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed');
      setBusy(false);
    }
  };

  const enroll = (ids: number[]) =>
    run(async () => {
      const out = await call('/enroll', { method: 'POST', body: { registrationIds: ids } });
      const fresh: IssuedPin[] = out.enrolled.filter((e: { pin: string | null }) => e.pin).map((e: IssuedPin) => e);
      if (fresh.length) setPins((p) => [...fresh, ...p]);
      const errs = out.errors.map((e: { error: string }) => e.error).join('; ');
      return `Enrolled ${out.enrolled.length} student(s)${fresh.length ? `, ${fresh.length} new PIN(s) below — send them now, they are shown only once` : ''}.${errs ? ` Errors: ${errs}` : ''}`;
    });

  const resetPin = (s: StudentRow) =>
    run(async () => {
      if (!window.confirm(`Give ${s.reg_no} ${s.name} a new PIN? The old PIN stops working and they are signed out.`)) return;
      const out = await call(`/students/${s.student_id}/pin`, { method: 'POST' });
      setPins((p) => [{ name: out.name, phone: out.phone, regNo: s.reg_no, pin: out.pin }, ...p]);
      return `New PIN for ${s.reg_no} is below.`;
    });

  const saveDay = (m: Module, override?: { unlocked: boolean; opens: string; closes: string }) =>
    run(async () => {
      const d = override || drafts[m.id];
      await call('/schedule', {
        method: 'PUT',
        body: {
          batch: data!.batch,
          moduleId: m.id,
          unlocked: d.unlocked,
          quizOpensAt: d.opens ? new Date(d.opens).toISOString() : null,
          quizClosesAt: d.closes ? new Date(d.closes).toISOString() : null,
        },
      });
      return `Day ${m.day_no} saved.`;
    });

  const openNow = (m: Module, hours: number) => {
    const now = new Date();
    saveDay(m, { unlocked: true, opens: toLocalInput(now.toISOString()), closes: toLocalInput(new Date(now.getTime() + hours * 3600e3).toISOString()) });
  };

  const closeNow = (m: Module) => {
    const d = drafts[m.id];
    saveDay(m, { ...d, closes: toLocalInput(new Date().toISOString()) });
  };

  const resetAttempt = (s: StudentRow, m: Module, a: AttemptCell) =>
    run(async () => {
      if (!window.confirm(`Delete ${s.reg_no} ${s.name}'s Day ${m.day_no} attempt (${a.submitted_at ? `${a.score}/${a.max_score}` : 'in progress'}) so they can take it again?`)) return;
      await call(`/attempts/${a.id}`, { method: 'DELETE' });
      return `Day ${m.day_no} attempt deleted for ${s.reg_no}; they can retake it while the quiz is open.`;
    });

  const setStatus = (s: StudentRow, status: 'active' | 'suspended') =>
    run(async () => {
      if (status === 'suspended' && !window.confirm(`Block ${s.reg_no} ${s.name} from the LMS?`)) return;
      await call(`/enrollments/${s.enrollment_id}/status`, { method: 'POST', body: { status } });
      return `${s.reg_no} ${status === 'suspended' ? 'blocked' : 'reactivated'}.`;
    });

  const approve = (s: StudentRow) =>
    run(async () => {
      const summary = `Quizzes ${s.marks.dailyScore}/${s.marks.dailyMax} (${s.marks.dailyScaled}/${data!.rules.dailyQuizzes}), final ${s.marks.finalScore ?? '—'} (${s.marks.finalScaled ?? '—'}/${data!.rules.finalExam})`;
      let holderName: string | undefined;
      let completedOn: string | undefined;
      if (s.certificate_paid && !s.certificate_no) {
        const isEnglish = /^[A-Za-z][A-Za-z .'-]+$/.test(s.name);
        const name = window.prompt(
          `Approve completion for ${s.reg_no} (${s.name}).\n${summary}\n\nThis issues the certificate. Name to PRINT, in English letters (cannot be changed later):`,
          isEnglish ? s.name : ''
        );
        if (!name?.trim()) return;
        holderName = name.trim();
        const date = window.prompt('Course completion date (YYYY-MM-DD):', new Date().toISOString().slice(0, 10));
        if (!date) return;
        completedOn = date;
      } else if (!window.confirm(`Approve completion for ${s.reg_no} (${s.name})?\n${summary}${s.certificate_no ? '' : '\n\nCertificate fee is not paid, so no certificate will be issued yet.'}`)) {
        return;
      }
      const out = await call(`/enrollments/${s.enrollment_id}/approve`, { method: 'POST', body: { holderName, completedOn } });
      if (out.certificateNo) return `Approved. Certificate ${out.certificateNo}: ${verifyLink(out.certificateNo)}`;
      return `Approved. ${out.certificateNote || ''}`;
    });

  const downloadCsv = () => {
    if (!data) return;
    const dayCols = data.modules.map((m) => `day${m.day_no}${m.quiz_kind === 'final' ? '_final' : ''}`);
    const lines = [['reg_no', 'name', 'phone', 'status', ...dayCols, `quizzes_out_of_${data.rules.dailyQuizzes}`, `final_out_of_${data.rules.finalExam}`, 'approved', 'certificate_no'].join(',')];
    for (const s of data.students) {
      const cells = data.modules.map((m) => {
        const a = s.attempts[m.id];
        return a?.submitted_at ? `${a.score}/${a.max_score}` : '';
      });
      lines.push(
        [s.reg_no, s.name, s.phone, s.status || 'not enrolled', ...cells, s.marks.dailyScaled, s.marks.finalScaled ?? '', s.approved_at ? 'yes' : '', s.certificate_no || '']
          .map(csvCell)
          .join(',')
      );
    }
    const blob = new Blob(['﻿' + lines.join('\n')], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `lms_results_${data.batch}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const notEnrolled = useMemo(() => data?.students.filter((s) => !s.enrollment_id && s.admission_paid) ?? [], [data]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-2 text-sm font-semibold">
          Batch
          <select className="form-field w-auto py-2" value={batch || data?.batch || ''} onChange={(e) => setBatch(e.target.value)}>
            {(data?.batches?.length ? data.batches : [data?.batch || '']).map((b) => (
              <option key={b} value={b}>{b}</option>
            ))}
          </select>
        </label>
        <button type="button" className="brand-button-secondary px-4 py-2" onClick={load} disabled={busy}>Refresh</button>
        <button type="button" className="brand-button-secondary px-4 py-2" onClick={downloadCsv} disabled={!data}>Results CSV</button>
        <a className="brand-button-secondary px-4 py-2" href="/learn/" target="_blank" rel="noreferrer">Open student portal ↗</a>
        {view === 'schedule' && <span className="text-sm text-ink/60">Slides & class materials appear for students as soon as a day is open.</span>}
        {busy && <span className="text-sm text-ink/60">Working…</span>}
      </div>

      {error && <div role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}
      {notice && <div role="status" className="break-words rounded-xl border border-shonar/30 bg-mint p-3 text-sm text-ink">{notice}</div>}

      {pins.length > 0 && (
        <section className="rounded-2xl border border-sunrise bg-sunrise/10 p-4">
          <div className="mb-3 flex items-center justify-between gap-3">
            <h3 className="font-bold">Login PINs to send (shown only in this session)</h3>
            <button type="button" className="text-sm underline" onClick={() => setPins([])}>Clear</button>
          </div>
          <ul className="space-y-2">
            {pins.map((p, i) => (
              <li key={`${p.phone}-${i}`} className="flex flex-wrap items-center gap-3 rounded-xl bg-white p-3 text-sm">
                <span className="font-semibold">{p.regNo ? `${p.regNo} · ` : ''}{p.name}</span>
                <span className="text-ink/70">{p.phone}</span>
                <span className="rounded bg-ink px-2 py-0.5 font-mono text-base tracking-widest text-white">{p.pin}</span>
                <span className="ml-auto flex gap-2">
                  <button type="button" className="brand-button-secondary px-3 py-1.5 text-xs" onClick={() => navigator.clipboard.writeText(pinMessage(p)).then(() => setNotice(`Message for ${p.name} copied.`))}>
                    Copy message
                  </button>
                  <a className="brand-button-green px-3 py-1.5 text-xs" target="_blank" rel="noreferrer" href={`https://wa.me/88${p.phone}?text=${encodeURIComponent(pinMessage(p))}`}>
                    WhatsApp
                  </a>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {data && (
        <>
          {view === 'schedule' && (
          <section>
            <h3 className="mb-2 text-lg font-bold">Days & quiz windows — batch {data.batch}</h3>
            <p className="mb-3 text-sm text-ink/70">
              A day must be <strong>open</strong> for students to see it. Students can start the quiz only between “quiz opens” and “quiz closes” (your local time). Once started they get the full quiz time. Correct answers are shown to students after the quiz closes.
            </p>
            <div className="overflow-x-auto rounded-xl border border-ink/10">
              <table className="w-full min-w-[900px] text-sm">
                <thead className="bg-mint text-left">
                  <tr>
                    <th className="p-2">Day</th>
                    <th className="p-2">Quiz</th>
                    <th className="p-2">Open</th>
                    <th className="p-2">Quiz opens</th>
                    <th className="p-2">Quiz closes</th>
                    <th className="p-2">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {data.modules.map((m) => {
                    const d = drafts[m.id] || { unlocked: false, opens: '', closes: '' };
                    const set = (patch: Partial<typeof d>) => setDrafts((all) => ({ ...all, [m.id]: { ...d, ...patch } }));
                    return (
                      <tr key={m.id} className="border-t border-ink/10 align-middle">
                        <td className="p-2">
                          <span className="font-semibold">Day {m.day_no}</span>
                          <span className="block text-xs text-ink/60">{m.title_en}</span>
                        </td>
                        <td className="p-2 text-xs">{m.quiz_kind === 'final' ? 'Final exam' : 'Daily'} · {m.quiz_questions} MCQ · {m.quiz_minutes} min</td>
                        <td className="p-2">
                          <input type="checkbox" className="h-5 w-5 accent-[var(--brand-green)]" checked={d.unlocked} onChange={(e) => set({ unlocked: e.target.checked })} aria-label={`Day ${m.day_no} open`} />
                        </td>
                        <td className="p-2"><input type="datetime-local" className="form-field py-1.5 text-xs" value={d.opens} onChange={(e) => set({ opens: e.target.value })} /></td>
                        <td className="p-2"><input type="datetime-local" className="form-field py-1.5 text-xs" value={d.closes} onChange={(e) => set({ closes: e.target.value })} /></td>
                        <td className="p-2">
                          <div className="flex flex-wrap gap-1.5">
                            <button type="button" className="brand-button-green px-3 py-1.5 text-xs" onClick={() => saveDay(m)} disabled={busy}>Save</button>
                            <button type="button" className="brand-button-secondary px-3 py-1.5 text-xs" onClick={() => openNow(m, m.quiz_kind === 'final' ? 3 : 24)} disabled={busy}>
                              Open quiz now ({m.quiz_kind === 'final' ? '3 h' : '24 h'})
                            </button>
                            <button type="button" className="brand-button-secondary px-3 py-1.5 text-xs" onClick={() => closeNow(m)} disabled={busy || !d.opens}>Close quiz now</button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          )}

          {view === 'students' && (
          <section>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-lg font-bold">Students ({data.students.length})</h3>
              {notEnrolled.length > 0 && (
                <button type="button" className="brand-button-green px-4 py-2 text-sm" disabled={busy} onClick={() => enroll(notEnrolled.map((s) => s.registration_id))}>
                  Enroll all admitted ({notEnrolled.length}) & create PINs
                </button>
              )}
            </div>
            <p className="mb-3 text-sm text-ink/70">
              Only students whose admission fee is paid are listed. Each day shows the quiz score (click to allow a retake), “⚠ n” = times they left the quiz tab, and the small bar = class work ticked (slides, lab steps, practice tasks).
            </p>
            <div className="max-h-[70vh] overflow-auto rounded-xl border border-ink/10">
              <table className="w-full min-w-[960px] text-sm">
                <thead className="sticky top-0 bg-mint text-left">
                  <tr>
                    <th className="p-2">Student</th>
                    <th className="p-2">LMS</th>
                    {data.modules.map((m) => (
                      <th key={m.id} className="p-2 text-center">D{m.day_no}{m.quiz_kind === 'final' ? ' (F)' : ''}</th>
                    ))}
                    <th className="p-2 text-center">Quiz /{data.rules.dailyQuizzes}</th>
                    <th className="p-2 text-center">Final /{data.rules.finalExam}</th>
                    <th className="p-2">Completion</th>
                    <th className="p-2">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {data.students.map((s) => (
                    <tr key={s.registration_id} className="border-t border-ink/10 odd:bg-white even:bg-cream align-top">
                      <td className="p-2">
                        <span className="font-semibold">{s.reg_no}</span> {s.name}
                        <span className="block text-xs text-ink/60">{s.phone}</span>
                      </td>
                      <td className="p-2 text-xs">
                        {!s.enrollment_id ? (
                          <span className="text-ink/50">Not enrolled</span>
                        ) : (
                          <>
                            <span className={s.status === 'suspended' ? 'font-semibold text-red-700' : 'font-semibold text-shonar'}>{s.status}</span>
                            <span className="block text-ink/60">Last seen {fmt(s.last_seen_at)}</span>
                            {s.locked_until && new Date(s.locked_until) > new Date() && <span className="block text-red-700">Locked (wrong PINs)</span>}
                          </>
                        )}
                      </td>
                      {data.modules.map((m) => {
                        const a = s.attempts[m.id];
                        const done = s.progress?.[m.id] || 0;
                        return (
                          <td key={m.id} className="p-2 text-center">
                            {a ? (
                              <button type="button" className="font-semibold underline decoration-dotted" title="Quiz score — click to allow a retake" onClick={() => resetAttempt(s, m, a)}>
                                {a.submitted_at ? `${a.score}/${a.max_score}` : '…'}
                              </button>
                            ) : (
                              <span className="text-ink/30">—</span>
                            )}
                            {a && a.tab_switches > 0 && <span className="block text-xs text-amber-700">⚠ {a.tab_switches}</span>}
                            {m.progress_total > 0 && (
                              <span className="mx-auto mt-1.5 block w-10" title={`Class work ticked: ${done}/${m.progress_total} (slides, lab steps, tasks)`}>
                                <span className="block h-1.5 overflow-hidden rounded-full bg-ink/10">
                                  <span className="block h-full rounded-full bg-shonar" style={{ width: `${Math.round((done / m.progress_total) * 100)}%` }} />
                                </span>
                                <span className="block text-[10px] text-ink/50">{Math.round((done / m.progress_total) * 100)}%</span>
                              </span>
                            )}
                          </td>
                        );
                      })}
                      <td className="p-2 text-center font-semibold">{s.marks.dailyScaled}</td>
                      <td className="p-2 text-center font-semibold">{s.marks.finalScaled ?? '—'}</td>
                      <td className="p-2 text-xs">
                        {s.approved_at ? <span className="font-semibold text-shonar">Approved {fmt(s.approved_at)}{s.approved_by ? ` by ${s.approved_by}` : ''}</span> : <span className="text-ink/50">Not approved</span>}
                        {s.certificate_no && !s.certificate_revoked ? (
                          <a className="block text-shonar underline" href={`/certificate/certificate.html?no=${encodeURIComponent(s.certificate_no)}`} target="_blank" rel="noreferrer">
                            {s.certificate_no}
                          </a>
                        ) : (
                          <span className="block text-ink/50">{s.certificate_paid ? 'Cert fee paid' : 'Cert fee not paid'}</span>
                        )}
                      </td>
                      <td className="p-2">
                        <div className="flex flex-col items-stretch gap-1.5">
                          {!s.enrollment_id && s.admission_paid && (
                            <button type="button" className="brand-button-green px-3 py-1 text-xs" onClick={() => enroll([s.registration_id])} disabled={busy}>Enroll</button>
                          )}
                          {s.student_id && (
                            <button type="button" className="brand-button-secondary px-3 py-1 text-xs" onClick={() => resetPin(s)} disabled={busy}>New PIN</button>
                          )}
                          {s.enrollment_id && s.status !== 'suspended' && (!s.approved_at || (s.certificate_paid && !s.certificate_no)) && (
                            <button type="button" className="brand-button-primary px-3 py-1 text-xs" onClick={() => approve(s)} disabled={busy}>
                              {s.approved_at ? 'Issue certificate' : 'Approve'}
                            </button>
                          )}
                          {s.enrollment_id && (
                            <button type="button" className="brand-button-secondary px-3 py-1 text-xs" onClick={() => setStatus(s, s.status === 'suspended' ? 'active' : 'suspended')} disabled={busy}>
                              {s.status === 'suspended' ? 'Unblock' : 'Block'}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                  {!data.students.length && (
                    <tr><td colSpan={data.modules.length + 6} className="p-4 text-center text-ink/60">No admitted students in this batch yet.</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
          )}
        </>
      )}
    </div>
  );
}
