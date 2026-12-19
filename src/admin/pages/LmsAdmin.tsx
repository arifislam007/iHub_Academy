import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { verifyLink } from '../../app/lib/freeCourse';
import { staffApi } from '../api';
import { CoursePicker, useCourses, type QuizKind } from '../courses';

type Module = {
  id: number;
  day_no: number;
  title_bn: string;
  title_en: string;
  quiz_kind: QuizKind;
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
  /** Attendance so far (present + late count as attended; excused left out) */
  attendance?: { present: number; late: number; absent: number; excused: number; total: number; percent: number | null } | null;
  registration_id: number | null;
  reg_no: string | null;
  name: string;
  phone: string;
  admission_paid: boolean;
  certificate_paid: boolean;
  wants_certificate: boolean;
  enrollment_id: number | null;
  status: 'active' | 'suspended' | 'completed' | 'withdrawn' | null;
  withdrawn_at: string | null;
  withdrawn_by: string | null;
  withdraw_reason: string | null;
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
  course: { id: number; slug: string; title: string; builtin: boolean; status: 'draft' | 'published' };
  batch: string;
  batches: string[];
  rules: { dailyQuizzes: number; finalExam: number };
  modules: Module[];
  students: StudentRow[];
};

type IssuedPin = { name: string; phone: string; regNo?: string; pin: string; emailed?: boolean };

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

/** How to name a student in messages: registration number if they have one, else their name. */
const who = (s: StudentRow) => (s.reg_no ? `${s.reg_no} ${s.name}` : s.name);

export function LmsAdmin({ view, isAdmin = false }: { view: 'schedule' | 'students'; isAdmin?: boolean }) {
  const { courses, course, slug, setSlug } = useCourses();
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
    if (!slug) return;
    setBusy(true);
    setError('');
    try {
      const out: Overview = await call(`/overview?course=${encodeURIComponent(slug)}${batch ? `&batch=${encodeURIComponent(batch)}` : ''}`);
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
  }, [call, batch, slug]);

  useEffect(() => {
    load();
  }, [load]);

  const pickCourse = (s: string) => {
    setBatch('');
    setData(null);
    setSlug(s);
  };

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
      const out = await call('/enroll', { method: 'POST', body: { course: slug, registrationIds: ids } });
      const fresh: IssuedPin[] = out.enrolled.filter((e: { pin: string | null }) => e.pin).map((e: IssuedPin) => e);
      if (fresh.length) setPins((p) => [...fresh, ...p]);
      const mailed = out.enrolled.filter((e: { emailed?: boolean }) => e.emailed).length;
      const errs = out.errors.map((e: { error: string }) => e.error).join('; ');
      return `Enrolled ${out.enrolled.length} student(s)${mailed ? `, ${mailed} emailed their login details` : ''}${fresh.length ? `, ${fresh.length} new PIN(s) below — send the ones not emailed, they are shown only once` : ''}.${errs ? ` Errors: ${errs}` : ''}`;
    });

  const resetPin = (s: StudentRow) =>
    run(async () => {
      if (!window.confirm(`Give ${who(s)} a new PIN? The old PIN stops working and they are signed out.`)) return;
      const out = await call(`/students/${s.student_id}/pin`, { method: 'POST' });
      setPins((p) => [{ name: out.name, phone: out.phone, regNo: s.reg_no ?? undefined, pin: out.pin, emailed: out.emailed }, ...p]);
      return out.emailed ? `New PIN for ${who(s)} is below — also emailed to ${out.email}.` : `New PIN for ${who(s)} is below.`;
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
      if (!window.confirm(`Delete ${who(s)}'s Day ${m.day_no} attempt (${a.submitted_at ? `${a.score}/${a.max_score}` : 'in progress'}) so they can take it again?`)) return;
      await call(`/attempts/${a.id}`, { method: 'DELETE' });
      return `Day ${m.day_no} attempt deleted for ${who(s)}; they can retake it while the quiz is open.`;
    });

  const setStatus = (s: StudentRow, status: 'active' | 'suspended') =>
    run(async () => {
      if (status === 'suspended' && !window.confirm(`Block ${who(s)} from the LMS?`)) return;
      await call(`/enrollments/${s.enrollment_id}/status`, { method: 'POST', body: { status } });
      return `${who(s)} ${status === 'suspended' ? 'blocked' : 'reactivated'}.`;
    });

  const removeStudent = (s: StudentRow) =>
    run(async () => {
      if (!window.confirm(`Take ${s.name} out of this course? Their login stays (for other courses).`)) return;
      await call(`/enrollments/${s.enrollment_id}`, { method: 'DELETE' });
      return `${s.name} removed from the course.`;
    });

  const withdraw = (s: StudentRow) =>
    run(async () => {
      const reason = window.prompt(
        `Withdraw ${who(s)} from “${data!.course.title}”?\n\nThey can no longer open this course and leave the class lists. Their marks, class work and any certificate are kept, and you can reinstate them later.\n\nReason (optional, staff only):`,
        ''
      );
      if (reason === null) return;
      await call(`/enrollments/${s.enrollment_id}/withdraw`, { method: 'POST', body: { reason } });
      return `${who(s)} withdrawn from the course.`;
    });

  const reinstate = (s: StudentRow) =>
    run(async () => {
      if (!window.confirm(`Reinstate ${who(s)} in “${data!.course.title}”? They get access again with all their marks.`)) return;
      await call(`/enrollments/${s.enrollment_id}/reinstate`, { method: 'POST' });
      return `${who(s)} reinstated.`;
    });

  const [showWithdrawn, setShowWithdrawn] = useState(false);
  const [newStudent, setNewStudent] = useState({ name: '', phone: '', email: '', batch: '', cashAmount: '' });
  const addStudent = (e: FormEvent) => {
    e.preventDefault();
    if (!data) return;
    const target = newStudent.batch.trim() || data.batch;
    run(async () => {
      const out = await call(`/courses/${data.course.id}/students`, {
        method: 'POST',
        body: { name: newStudent.name, phone: newStudent.phone, email: newStudent.email, batch: target, ...(isAdmin && newStudent.cashAmount ? { cashAmount: Number(newStudent.cashAmount) } : {}) },
      });
      if (out.pin) setPins((p) => [{ name: out.name, phone: out.phone, pin: out.pin, emailed: out.emailed }, ...p]);
      setNewStudent({ name: '', phone: '', email: '', batch: '', cashAmount: '' });
      if (target !== data.batch) setBatch(target);
      const mail = out.emailed ? ` Login details emailed to ${out.emailedTo}.` : newStudent.email ? ' The email could not be sent — check Settings › Email.' : '';
      return out.pin
        ? `${out.name} added to batch ${out.batch}.${mail} Their new PIN is below${out.emailed ? '' : ' — send it now, it is shown only once'}.`
        : `${out.name} added to batch ${out.batch}. They already have a login (same mobile + PIN as before).${mail}`;
    });
  };

  const approve = (s: StudentRow) =>
    run(async () => {
      const label = who(s);
      const att = s.attendance;
      // A warning only: approval is never blocked by attendance
      const attLine = att && att.percent !== null ? `\nAttendance ${att.percent}% (${att.present + att.late} of ${att.present + att.late + att.absent} days)${att.percent < 75 ? ' — BELOW 75%' : ''}` : '';
      const summary = `Quizzes ${s.marks.dailyScore}/${s.marks.dailyMax} (${s.marks.dailyScaled}/${data!.rules.dailyQuizzes}), final ${s.marks.finalScore ?? '—'} (${s.marks.finalScaled ?? '—'}/${data!.rules.finalExam})${attLine}`;
      let holderName: string | undefined;
      let completedOn: string | undefined;
      if (s.certificate_paid && !s.certificate_no) {
        const isEnglish = /^[A-Za-z][A-Za-z .'-]+$/.test(s.name);
        const name = window.prompt(
          `Approve completion for ${label}.\n${summary}\n\nThis issues the certificate. Name to PRINT, in English letters (cannot be changed later):`,
          isEnglish ? s.name : ''
        );
        if (!name?.trim()) return;
        holderName = name.trim();
        const date = window.prompt('Course completion date (YYYY-MM-DD):', new Date(Date.now() + 6 * 3600e3).toISOString().slice(0, 10));
        if (!date) return;
        completedOn = date;
      } else if (!window.confirm(`Approve completion for ${label}?\n${summary}${s.certificate_no || !data!.course.builtin ? '' : '\n\nCertificate fee is not paid, so no certificate will be issued yet.'}`)) {
        return;
      }
      const out = await call(`/enrollments/${s.enrollment_id}/approve`, { method: 'POST', body: { holderName, completedOn } });
      if (out.certificateNo) return `Approved. Certificate ${out.certificateNo}: ${verifyLink(out.certificateNo)}`;
      return `Approved. ${out.certificateNote || ''}`;
    });

  const downloadCsv = () => {
    if (!data) return;
    const quizDays = data.modules.filter((m) => m.quiz_kind !== 'none');
    const dayCols = quizDays.map((m) => `day${m.day_no}${m.quiz_kind === 'final' ? '_final' : ''}`);
    const lines = [['reg_no', 'name', 'phone', 'status', ...dayCols, `quizzes_out_of_${data.rules.dailyQuizzes}`, `final_out_of_${data.rules.finalExam}`, 'approved', 'certificate_no'].join(',')];
    for (const s of data.students) {
      const cells = quizDays.map((m) => {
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
    a.download = `lms_results_${data.course.slug}_${data.batch}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const notEnrolled = useMemo(() => (data?.course.builtin ? data.students.filter((s) => !s.enrollment_id && s.admission_paid && s.registration_id) : []), [data]);
  const builtin = data?.course.builtin !== false;
  const withdrawnCount = data?.students.filter((s) => s.status === 'withdrawn').length ?? 0;
  const listed = data ? data.students.filter((s) => showWithdrawn || s.status !== 'withdrawn') : [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <CoursePicker courses={courses} slug={slug} onChange={pickCourse} />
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
      {course?.status === 'draft' && (
        <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">“{course.title}” is a draft: students cannot see it yet. Publish it on the Courses page when it is ready.</p>
      )}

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
                {p.emailed && <span className="rounded-full bg-mint px-2 py-0.5 text-xs font-semibold text-shonar">Emailed ✓</span>}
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
                        <td className="p-2 text-xs">{m.quiz_kind === 'none' ? <span className="text-ink/50">No quiz</span> : `${m.quiz_kind === 'final' ? 'Final exam' : 'Daily'} · ${m.quiz_questions} MCQ · ${m.quiz_minutes} min`}</td>
                        <td className="p-2">
                          <input type="checkbox" className="h-5 w-5 accent-[var(--brand-green)]" checked={d.unlocked} onChange={(e) => set({ unlocked: e.target.checked })} aria-label={`Day ${m.day_no} open`} />
                        </td>
                        {m.quiz_kind === 'none' ? (
                          <td className="p-2 text-xs text-ink/40" colSpan={2}>—</td>
                        ) : (
                          <>
                            <td className="p-2"><input type="datetime-local" className="form-field py-1.5 text-xs" value={d.opens} onChange={(e) => set({ opens: e.target.value })} /></td>
                            <td className="p-2"><input type="datetime-local" className="form-field py-1.5 text-xs" value={d.closes} onChange={(e) => set({ closes: e.target.value })} /></td>
                          </>
                        )}
                        <td className="p-2">
                          <div className="flex flex-wrap gap-1.5">
                            <button type="button" className="brand-button-green px-3 py-1.5 text-xs" onClick={() => saveDay(m)} disabled={busy}>Save</button>
                            {m.quiz_kind !== 'none' && (
                              <>
                                <button type="button" className="brand-button-secondary px-3 py-1.5 text-xs" onClick={() => openNow(m, m.quiz_kind === 'final' ? 3 : 24)} disabled={busy}>
                                  Open quiz now ({m.quiz_kind === 'final' ? '3 h' : '24 h'})
                                </button>
                                <button type="button" className="brand-button-secondary px-3 py-1.5 text-xs" onClick={() => closeNow(m)} disabled={busy || !d.opens}>Close quiz now</button>
                              </>
                            )}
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
              <div className="flex flex-wrap items-center gap-3">
                <h3 className="text-lg font-bold">Students ({data.students.length - withdrawnCount})</h3>
                {withdrawnCount > 0 && (
                  <label className="flex items-center gap-2 text-sm text-ink/70">
                    <input type="checkbox" className="h-4 w-4 accent-[var(--brand-green)]" checked={showWithdrawn} onChange={(e) => setShowWithdrawn(e.target.checked)} />
                    Show withdrawn ({withdrawnCount})
                  </label>
                )}
              </div>
              {notEnrolled.length > 0 && (
                <button type="button" className="brand-button-green px-4 py-2 text-sm" disabled={busy} onClick={() => enroll(notEnrolled.map((s) => s.registration_id))}>
                  Enroll all admitted ({notEnrolled.length}) & create PINs
                </button>
              )}
            </div>
            {!builtin && (
              <form onSubmit={addStudent} className={`mb-4 grid gap-3 rounded-2xl border border-ink/10 bg-cream/60 p-4 md:items-end ${isAdmin ? 'md:grid-cols-2 xl:grid-cols-[1.1fr_0.9fr_1.1fr_0.8fr_0.7fr_auto]' : 'md:grid-cols-2 xl:grid-cols-[1.1fr_0.9fr_1.1fr_0.8fr_auto]'}`}>
                <label className="block text-sm font-semibold">
                  Student name
                  <input className="form-field mt-1 py-2" value={newStudent.name} maxLength={100} onChange={(e) => setNewStudent({ ...newStudent, name: e.target.value })} required />
                </label>
                <label className="block text-sm font-semibold">
                  Mobile (login)
                  <input className="form-field mt-1 py-2" inputMode="tel" placeholder="01XXXXXXXXX" value={newStudent.phone} maxLength={14} onChange={(e) => setNewStudent({ ...newStudent, phone: e.target.value })} required />
                </label>
                <label className="block text-sm font-semibold">
                  Email <span className="font-normal text-ink/55">(optional — login details are emailed)</span>
                  <input className="form-field mt-1 py-2" type="email" placeholder="student@example.com" value={newStudent.email} maxLength={254} onChange={(e) => setNewStudent({ ...newStudent, email: e.target.value })} />
                </label>
                <label className="block text-sm font-semibold">
                  Batch
                  <select className="form-field mt-1 py-2" value={newStudent.batch || data.batch} onChange={(e) => setNewStudent({ ...newStudent, batch: e.target.value })} required>
                    {!data.batches.length && <option value="">No batches — create one first</option>}
                    {data.batches.map((b) => <option key={b} value={b}>{b}</option>)}
                  </select>
                </label>
                {isAdmin && (
                  <label className="block text-sm font-semibold">
                    Cash received ৳
                    <input className="form-field mt-1 py-2" type="number" min={0} step="1" placeholder="0" value={newStudent.cashAmount} onChange={(e) => setNewStudent({ ...newStudent, cashAmount: e.target.value })} />
                  </label>
                )}
                <button type="submit" className="brand-button-green px-5 py-2.5" disabled={busy || !data.batches.length}>Add & create PIN</button>
                <p className={`text-xs text-ink/60 ${isAdmin ? 'md:col-span-5' : 'md:col-span-4'}`}>Batches come from this course only (create more on the Batches page). Students of this course log in at /learn/ with their mobile number and PIN. Someone who already has a login (e.g. from the free course) keeps the same PIN and sees both courses.</p>
              </form>
            )}
            <p className="mb-3 text-sm text-ink/70">
              {builtin ? 'Only students whose admission fee is paid are listed. ' : ''} Each day shows the quiz score (click to allow a retake), “⚠ n” = times they left the quiz tab, and the small bar = class work ticked (slides, lab steps, practice tasks).
            </p>
            <div className="max-h-[70vh] overflow-auto rounded-xl border border-ink/10">
              <table className="w-full min-w-[960px] text-sm">
                <thead className="sticky top-0 bg-mint text-left">
                  <tr>
                    <th className="p-2">Student</th>
                    <th className="p-2">LMS</th>
                    {data.modules.map((m) => (
                      <th key={m.id} className="p-2 text-center" title={m.quiz_kind === 'none' ? 'No quiz this day' : undefined}>D{m.day_no}{m.quiz_kind === 'final' ? ' (F)' : ''}</th>
                    ))}
                    <th className="p-2 text-center">Quiz /{data.rules.dailyQuizzes}</th>
                    <th className="p-2 text-center">Final /{data.rules.finalExam}</th>
                    <th className="p-2">Completion</th>
                    <th className="p-2">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {listed.map((s) => (
                    <tr key={s.enrollment_id ?? `r${s.registration_id}`} className={`border-t border-ink/10 align-top ${s.status === 'withdrawn' ? 'bg-ink/5 text-ink/55' : 'odd:bg-white even:bg-cream'}`}>
                      <td className="p-2">
                        {s.reg_no && <span className="font-semibold">{s.reg_no} </span>}{s.name}
                        <span className="block text-xs text-ink/60">{s.phone}</span>
                      </td>
                      <td className="p-2 text-xs">
                        {!s.enrollment_id ? (
                          <span className="text-ink/50">Not enrolled</span>
                        ) : s.status === 'withdrawn' ? (
                          <>
                            <span className="font-semibold text-red-700">Withdrawn</span>
                            <span className="block">{fmt(s.withdrawn_at)}{s.withdrawn_by ? ` by ${s.withdrawn_by}` : ''}</span>
                            {s.withdraw_reason && <span className="block italic">“{s.withdraw_reason}”</span>}
                          </>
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
                          <span className="block text-ink/50">{!builtin ? 'Certificate on approval (in course fee)' : s.certificate_paid ? 'Cert fee paid' : 'Cert fee not paid'}</span>
                        )}
                      </td>
                      <td className="p-2">
                        <div className="flex flex-col items-stretch gap-1.5">
                          {!s.enrollment_id && s.admission_paid && s.registration_id && (
                            <button type="button" className="brand-button-green px-3 py-1 text-xs" onClick={() => enroll([s.registration_id!])} disabled={busy}>Enroll</button>
                          )}
                          {s.student_id && (
                            <button type="button" className="brand-button-secondary px-3 py-1 text-xs" onClick={() => resetPin(s)} disabled={busy}>New PIN</button>
                          )}
                          {s.status === 'withdrawn' ? (
                            isAdmin ? (
                              <button type="button" className="brand-button-green px-3 py-1 text-xs" onClick={() => reinstate(s)} disabled={busy}>Reinstate</button>
                            ) : (
                              <span className="text-xs">Only an admin can reinstate</span>
                            )
                          ) : (
                          <>
                          {isAdmin && !builtin && s.enrollment_id && !Object.keys(s.attempts).length && (
                            <button type="button" className="brand-button-secondary px-3 py-1 text-xs text-red-700" onClick={() => removeStudent(s)} disabled={busy}>Remove</button>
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
                          {isAdmin && s.enrollment_id && (
                            <button type="button" className="brand-button-secondary px-3 py-1 text-xs text-red-700" onClick={() => withdraw(s)} disabled={busy}>Withdraw</button>
                          )}
                          </>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                  {!listed.length && (
                    <tr><td colSpan={data.modules.length + 6} className="p-4 text-center text-ink/60">{builtin ? 'No admitted students in this batch yet.' : 'No students in this batch yet — add them above.'}</td></tr>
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
