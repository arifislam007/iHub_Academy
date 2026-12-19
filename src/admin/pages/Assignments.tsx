import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ArrowLeft, Download, FileText, Loader2, Pencil, Plus, Trash2, X } from 'lucide-react';
import { fmtDateTime, staffApi } from '../api';
import { CoursePicker, useCourses } from '../courses';

type Assignment = {
  id: number; courseId: number; moduleId: number | null; day: number | null; batch: string | null; title: string; instructions: string;
  dueAt: string | null; maxMarks: number; allowFiles: boolean; allowLate: boolean; published: boolean; createdBy: string | null;
  submitted?: number; graded?: number; students?: number;
};
type Submission = { id: number; answer: string; files: { id: string; name: string; size: number; type: string }[]; submittedAt: string | null; late: boolean; marks: number | null; feedback: string | null; gradedBy: string | null; gradedAt: string | null };
type StudentRow = { enrollmentId: number; name: string; phone: string; batch: string; submission: Submission | null };
type Day = { id: number; day: number; titleEn: string; titleBn: string };
type Form = { id: number | null; title: string; instructions: string; batch: string; moduleId: string; dueAt: string; maxMarks: string; allowFiles: boolean; allowLate: boolean; published: boolean };

const toLocal = (iso: string | null) => (iso ? new Date(new Date(iso).getTime() + 6 * 3600e3).toISOString().slice(0, 16) : '');
const fromLocal = (v: string) => (v ? new Date(`${v}:00+06:00`).toISOString() : null);
const kb = (n: number) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(n / 1024)} KB`);
const csvCell = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;

/** Set assignments for a course or one batch, see who submitted, grade with marks and feedback. */
export function Assignments() {
  const { courses, course, slug, setSlug, error: coursesError } = useCourses();
  const [batches, setBatches] = useState<string[]>([]);
  const [days, setDays] = useState<Day[]>([]);
  const [batch, setBatch] = useState('');
  const [list, setList] = useState<Assignment[]>([]);
  const [form, setForm] = useState<Form | null>(null);
  const [open, setOpen] = useState<{ assignment: Assignment; students: StudentRow[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    if (!course) return;
    setOpen(null);
    staffApi<{ batches: { batch: string }[]; days: Day[] }>(`/api/lms/admin/courses/${course.id}`)
      .then((r) => {
        setBatches(r.batches.map((b) => b.batch));
        setDays(r.days);
        setBatch((cur) => (r.batches.some((b) => b.batch === cur) ? cur : ''));
      })
      .catch((e) => setError(e instanceof Error ? e.message : 'Could not load the course.'));
  }, [course]);

  const load = useCallback(async () => {
    if (!course) return;
    try {
      const r = await staffApi<{ assignments: Assignment[] }>(`/api/lms/admin/assignments?course=${course.id}${batch ? `&batch=${encodeURIComponent(batch)}` : ''}`);
      setList(r.assignments);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load assignments.');
    }
  }, [course, batch]);

  useEffect(() => {
    load();
  }, [load]);

  const openSubmissions = async (a: Assignment) => {
    setError('');
    try {
      setOpen(await staffApi(`/api/lms/admin/assignments/${a.id}/submissions`));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load submissions.');
    }
  };

  const run = async (fn: () => Promise<string | void>, reloadOpen = false) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const msg = await fn();
      if (msg) setNotice(msg);
      await load();
      if (reloadOpen && open) await openSubmissions(open.assignment);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Action failed');
    } finally {
      setBusy(false);
    }
  };

  const blank = (): Form => ({ id: null, title: '', instructions: '', batch: batch || (batches.length === 1 ? batches[0] : ''), moduleId: '', dueAt: '', maxMarks: '10', allowFiles: true, allowLate: true, published: true });

  const save = (e: FormEvent) => {
    e.preventDefault();
    if (!form || !course) return;
    const body = {
      courseId: course.id, title: form.title, instructions: form.instructions, batch: form.batch || null, moduleId: form.moduleId ? Number(form.moduleId) : null,
      dueAt: fromLocal(form.dueAt), maxMarks: Number(form.maxMarks), allowFiles: form.allowFiles, allowLate: form.allowLate, published: form.published,
    };
    run(async () => {
      if (form.id) await staffApi(`/api/lms/admin/assignments/${form.id}`, { method: 'PATCH', body });
      else await staffApi('/api/lms/admin/assignments', { method: 'POST', body });
      setForm(null);
      return form.id ? 'Assignment updated.' : 'Assignment set — students see it on their portal.';
    });
  };

  const remove = (a: Assignment) =>
    run(async () => {
      if (!window.confirm(`Delete “${a.title}”?${a.submitted ? `\n\n${a.submitted} submission(s) and their files will be deleted too.` : ''}`)) return;
      await staffApi(`/api/lms/admin/assignments/${a.id}`, { method: 'DELETE' });
      setOpen(null);
      return 'Assignment deleted.';
    });

  const grade = (s: StudentRow, marks: string, feedback: string) =>
    run(async () => {
      await staffApi(`/api/lms/admin/assignments/${open!.assignment.id}/submissions/${s.submission!.id}/grade`, { method: 'POST', body: { marks: marks === '' ? null : Number(marks), feedback } });
      return marks === '' ? `Grade cleared for ${s.name}.` : `Graded ${s.name}: ${marks}/${open!.assignment.maxMarks}.`;
    }, true);

  const downloadCsv = () => {
    if (!open) return;
    const lines = [['name', 'phone', 'batch', 'status', 'submitted_at', 'late', 'marks', `out_of`, 'feedback'].map(csvCell).join(',')];
    for (const s of open.students) {
      const sub = s.submission;
      lines.push([s.name, s.phone, s.batch, sub?.gradedAt ? 'graded' : sub?.submittedAt ? 'submitted' : 'not submitted', sub?.submittedAt ? fmtDateTime(sub.submittedAt) : '', sub?.late ? 'yes' : '', sub?.marks ?? '', open.assignment.maxMarks, sub?.feedback ?? ''].map(csvCell).join(','));
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8' }));
    a.download = `assignment_${open.assignment.id}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  if (open) {
    const a = open.assignment;
    const done = open.students.filter((s) => s.submission?.submittedAt).length;
    return (
      <div className="space-y-4">
        <button type="button" className="inline-flex items-center gap-1 text-sm font-semibold text-shonar" onClick={() => setOpen(null)}><ArrowLeft className="h-4 w-4" aria-hidden="true" /> All assignments</button>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-xl font-bold">{a.title}</h2>
            <p className="text-sm text-ink/60">{a.batch ? `Batch ${a.batch}` : 'All batches'} · out of {a.maxMarks}{a.dueAt ? ` · due ${fmtDateTime(a.dueAt)}` : ''} · {done}/{open.students.length} submitted</p>
          </div>
          <button type="button" className="brand-button-secondary px-4 py-2 text-sm" onClick={downloadCsv}><Download className="h-4 w-4" aria-hidden="true" /> Marks CSV</button>
        </div>
        {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
        {notice && <p role="status" className="rounded-xl border border-shonar/30 bg-mint p-3 text-sm">{notice}</p>}
        <ul className="space-y-3">
          {open.students.map((s) => <SubmissionRow key={s.enrollmentId} s={s} assignment={a} busy={busy} onGrade={grade} />)}
          {!open.students.length && <li className="rounded-xl bg-cream p-6 text-center text-sm text-ink/60">No students for this assignment yet.</li>}
        </ul>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end gap-3">
        <CoursePicker courses={courses} slug={slug} onChange={setSlug} />
        <label className="text-sm font-semibold">Batch
          <select className="form-field mt-1 w-auto py-2" value={batch} onChange={(e) => setBatch(e.target.value)}>
            <option value="">All my batches</option>
            {batches.map((b) => <option key={b} value={b}>{b}</option>)}
          </select>
        </label>
        <button type="button" className="brand-button-green ml-auto px-5 py-2.5" onClick={() => setForm(blank())} disabled={!course}><Plus className="h-4 w-4" aria-hidden="true" /> New assignment</button>
      </div>
      {(error || coursesError) && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error || coursesError}</p>}
      {notice && <p role="status" className="rounded-xl border border-shonar/30 bg-mint p-3 text-sm">{notice}</p>}
      {list.length === 0 ? (
        <div className="rounded-2xl bg-cream p-10 text-center text-ink/60"><FileText className="mx-auto mb-2 h-8 w-8 text-ink/30" aria-hidden="true" /> No assignments for this course yet.</div>
      ) : (
        <ul className="space-y-3">
          {list.map((a) => (
            <li key={a.id} className="flex flex-col gap-3 rounded-2xl border border-ink/10 bg-white p-4 sm:flex-row sm:items-center">
              <button type="button" className="min-w-0 flex-1 text-left" onClick={() => openSubmissions(a)}>
                <p className="font-bold hover:text-shonar">{a.title}{!a.published && <span className="ml-2 pill bg-ink/10 text-xs text-ink/60">Hidden</span>}</p>
                <p className="text-xs text-ink/60">{a.batch ? `Batch ${a.batch}` : 'All batches'}{a.day ? ` · Day ${a.day}` : ''} · out of {a.maxMarks}{a.dueAt ? ` · due ${fmtDateTime(a.dueAt)}` : ' · no deadline'}{a.dueAt && !a.allowLate ? ' · no late work' : ''}</p>
              </button>
              <div className="flex items-center gap-3 text-sm">
                <span className="rounded-full bg-mint px-3 py-1 font-semibold text-shonar">{a.submitted ?? 0}/{a.students ?? 0} submitted</span>
                <span className="text-ink/60">{a.graded ?? 0} graded</span>
                <button type="button" className="rounded-lg p-2 text-ink/60 hover:bg-mint hover:text-shonar" disabled={busy} aria-label="Edit"
                  onClick={() => setForm({ id: a.id, title: a.title, instructions: a.instructions, batch: a.batch ?? '', moduleId: a.moduleId ? String(a.moduleId) : '', dueAt: toLocal(a.dueAt), maxMarks: String(a.maxMarks), allowFiles: a.allowFiles, allowLate: a.allowLate, published: a.published })}>
                  <Pencil className="h-4 w-4" />
                </button>
                <button type="button" className="rounded-lg p-2 text-ink/60 hover:bg-red-50 hover:text-red-700" disabled={busy} onClick={() => remove(a)} aria-label="Delete"><Trash2 className="h-4 w-4" /></button>
              </div>
            </li>
          ))}
        </ul>
      )}

      {form && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-ink/50 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-labelledby="asg-title">
          <form onSubmit={save} className="max-h-[92vh] w-full max-w-xl overflow-y-auto rounded-t-[1.75rem] bg-white p-6 shadow-2xl sm:rounded-[1.75rem]">
            <div className="flex items-start justify-between gap-3">
              <h2 id="asg-title" className="text-lg font-bold">{form.id ? 'Edit assignment' : 'New assignment'}</h2>
              <button type="button" className="rounded-full p-2 hover:bg-mint" onClick={() => setForm(null)} aria-label="Close"><X className="h-5 w-5" /></button>
            </div>
            <label className="mt-4 block text-sm font-semibold">Title<input className="form-field mt-1" value={form.title} maxLength={150} onChange={(e) => setForm({ ...form, title: e.target.value })} required /></label>
            <label className="mt-3 block text-sm font-semibold">Instructions<textarea className="form-field mt-1 min-h-32" value={form.instructions} maxLength={10000} onChange={(e) => setForm({ ...form, instructions: e.target.value })} placeholder="What students should do and hand in (Bangla or English)." /></label>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <label className="text-sm font-semibold">For
                <select className="form-field mt-1 py-2" value={form.batch} onChange={(e) => setForm({ ...form, batch: e.target.value })}>
                  <option value="">All batches</option>
                  {batches.map((b) => <option key={b} value={b}>Batch {b}</option>)}
                </select>
              </label>
              <label className="text-sm font-semibold">Course day <span className="font-normal text-ink/55">(optional)</span>
                <select className="form-field mt-1 py-2" value={form.moduleId} onChange={(e) => setForm({ ...form, moduleId: e.target.value })}>
                  <option value="">—</option>
                  {days.map((d) => <option key={d.id} value={d.id}>Day {d.day} · {d.titleEn || d.titleBn}</option>)}
                </select>
              </label>
              <label className="text-sm font-semibold">Due <span className="font-normal text-ink/55">(optional)</span><input type="datetime-local" className="form-field mt-1 py-2" value={form.dueAt} onChange={(e) => setForm({ ...form, dueAt: e.target.value })} /></label>
              <label className="text-sm font-semibold">Out of (marks)<input type="number" min={1} max={1000} className="form-field mt-1 py-2" value={form.maxMarks} onChange={(e) => setForm({ ...form, maxMarks: e.target.value })} required /></label>
            </div>
            <div className="mt-3 space-y-2 text-sm">
              <label className="flex items-center gap-2"><input type="checkbox" className="h-4 w-4 accent-shonar" checked={form.allowFiles} onChange={(e) => setForm({ ...form, allowFiles: e.target.checked })} /> Students can attach files (PDF, images, Office, ZIP, TXT · up to 5 × 10 MB)</label>
              <label className="flex items-center gap-2"><input type="checkbox" className="h-4 w-4 accent-shonar" checked={form.allowLate} onChange={(e) => setForm({ ...form, allowLate: e.target.checked })} /> Accept late work after the due time (marked “late”)</label>
              <label className="flex items-center gap-2"><input type="checkbox" className="h-4 w-4 accent-shonar" checked={form.published} onChange={(e) => setForm({ ...form, published: e.target.checked })} /> Show to students</label>
            </div>
            <div className="mt-5 flex gap-2">
              <button type="button" className="brand-button-secondary flex-1" onClick={() => setForm(null)}>Cancel</button>
              <button type="submit" className="brand-button-green flex-1" disabled={busy}>{busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />} {form.id ? 'Save' : 'Set assignment'}</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

function SubmissionRow({ s, assignment, busy, onGrade }: { s: StudentRow; assignment: Assignment; busy: boolean; onGrade: (s: StudentRow, marks: string, feedback: string) => void }) {
  const sub = s.submission;
  const [marks, setMarks] = useState(sub?.marks === null || sub?.marks === undefined ? '' : String(sub.marks));
  const [feedback, setFeedback] = useState(sub?.feedback ?? '');
  const submitted = Boolean(sub?.submittedAt);
  return (
    <li className="rounded-2xl border border-ink/10 bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-semibold">{s.name} <span className="text-xs font-normal text-ink/55">{s.phone} · batch {s.batch}</span></p>
        {sub?.gradedAt ? (
          <span className="pill bg-mint text-shonar">Graded {sub.marks}/{assignment.maxMarks}</span>
        ) : submitted ? (
          <span className={`pill ${sub?.late ? 'bg-amber-100 text-amber-900' : 'bg-sky-100 text-sky-800'}`}>{sub?.late ? 'Submitted late' : 'Submitted'} · {fmtDateTime(sub!.submittedAt)}</span>
        ) : (
          <span className="pill bg-ink/10 text-ink/60">Not submitted</span>
        )}
      </div>
      {submitted && (
        <>
          {sub!.answer && <p className="mt-2 max-h-48 overflow-y-auto whitespace-pre-line rounded-xl bg-cream p-3 text-sm">{sub!.answer}</p>}
          {sub!.files.length > 0 && (
            <ul className="mt-2 flex flex-wrap gap-2">
              {sub!.files.map((f) => (
                <li key={f.id}>
                  <a className="inline-flex items-center gap-1 rounded-full bg-white px-3 py-1 text-xs font-semibold text-shonar ring-1 ring-shonar/30 hover:bg-mint" href={`/api/lms/admin/assignments/${assignment.id}/submissions/${sub!.id}/files/${f.id}`}>
                    <Download className="h-3.5 w-3.5" aria-hidden="true" /> {f.name} <span className="font-normal text-ink/50">({kb(f.size)})</span>
                  </a>
                </li>
              ))}
            </ul>
          )}
          <div className="mt-3 flex flex-wrap items-end gap-2">
            <label className="text-xs font-semibold">Marks (0–{assignment.maxMarks})<input type="number" min={0} max={assignment.maxMarks} step="0.5" className="form-field mt-1 w-28 py-1.5 text-sm" value={marks} onChange={(e) => setMarks(e.target.value)} /></label>
            <label className="min-w-0 flex-1 text-xs font-semibold">Feedback for the student<input className="form-field mt-1 py-1.5 text-sm" maxLength={3000} value={feedback} onChange={(e) => setFeedback(e.target.value)} /></label>
            <button type="button" className="brand-button-green px-4 py-2 text-sm" disabled={busy || marks === ''} onClick={() => onGrade(s, marks, feedback)}>{sub!.gradedAt ? 'Update grade' : 'Save grade'}</button>
            {sub!.gradedAt && <button type="button" className="px-2 py-2 text-xs text-ink/60 underline" disabled={busy} onClick={() => onGrade(s, '', '')}>Clear grade</button>}
          </div>
          {sub!.gradedBy && <p className="mt-1 text-xs text-ink/45">Graded by {sub!.gradedBy} · {fmtDateTime(sub!.gradedAt)}</p>}
        </>
      )}
    </li>
  );
}
