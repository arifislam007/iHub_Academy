import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  ArrowDown, ArrowUp, BookOpen, CheckCircle2, ExternalLink, EyeOff, FileText, HelpCircle, Loader2, Lock, Pencil, PlayCircle, Plus, Presentation, Trash2, Users, X,
} from 'lucide-react';
import { staffApi } from '../api';
import { quizLabel, rememberCourse, type CourseRow, type QuizKind } from '../courses';
import { CourseSales } from './CourseSales';

type Day = {
  id: number;
  day: number;
  titleBn: string;
  titleEn: string;
  quizKind: QuizKind;
  quizQuestions: number;
  quizMinutes: number;
  slides: number;
  questionCount: number;
  attempts: number;
  videos: number;
  files: number;
  hasGuide: boolean;
  hasPractice: boolean;
  topics?: string[];
};

type Detail = { course: CourseRow; days: Day[]; batches: { batch: string; n: number; is_current: boolean; admission_open: boolean; start_date: string | null }[] };

type DayForm = { titleBn: string; titleEn: string; quizKind: QuizKind; quizQuestions: string; quizMinutes: string; topics?: string };

const emptyDay: DayForm = { titleBn: '', titleEn: '', quizKind: 'none', quizQuestions: '10', quizMinutes: '10' };

export function Courses() {
  const [courses, setCourses] = useState<CourseRow[]>([]);
  const [selected, setSelected] = useState<number | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);

  const loadList = useCallback(async (pick?: number) => {
    try {
      const r = await staffApi<{ courses: CourseRow[] }>('/api/lms/admin/courses');
      setCourses(r.courses);
      setSelected((s) => pick ?? (r.courses.some((c) => c.id === s) ? s : r.courses.find((c) => !c.builtin)?.id ?? r.courses[0]?.id ?? null));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load');
    }
  }, []);

  const loadDetail = useCallback(async (id: number) => {
    try {
      setDetail(await staffApi<Detail>(`/api/lms/admin/courses/${id}`));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load');
    }
  }, []);

  useEffect(() => {
    loadList();
  }, [loadList]);

  useEffect(() => {
    setDetail(null);
    if (selected) loadDetail(selected);
  }, [selected, loadDetail]);

  /** Run a change; on success show `ok` and refresh the list and the open course. */
  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await fn();
      setNotice(ok);
      await loadList();
      if (selected) await loadDetail(selected);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Action failed');
      return false;
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      {notice && <p role="status" className="rounded-xl border border-shonar/30 bg-mint p-3 text-sm">{notice}</p>}

      <div className="grid gap-6 xl:grid-cols-[22rem_minmax(0,1fr)]">
        {/* Course list */}
        <aside className="space-y-3">
          <button type="button" className="brand-button-green w-full py-3" onClick={() => setCreating(true)}>
            <Plus className="h-5 w-5" aria-hidden="true" /> New course
          </button>
          <ul className="space-y-2" aria-label="Courses">
            {courses.map((c) => {
              const active = c.id === selected;
              return (
                <li key={c.id}>
                  <button
                    type="button"
                    onClick={() => setSelected(c.id)}
                    aria-current={active ? 'true' : undefined}
                    className={`w-full rounded-2xl border p-4 text-left transition ${active ? 'border-shonar bg-shonar text-white shadow-md' : 'border-ink/10 bg-white hover:border-shonar/50'}`}
                  >
                    <span className="flex items-start justify-between gap-2">
                      <span className="font-bold leading-snug">{c.title}</span>
                      <StatusPill status={c.status} builtin={c.builtin} inverted={active} />
                    </span>
                    <span className={`font-bangla mt-0.5 block text-sm ${active ? 'text-white/80' : 'text-ink/60'}`}>{c.titleBn}</span>
                    <span className={`mt-2 flex flex-wrap gap-x-3 text-xs ${active ? 'text-white/75' : 'text-ink/55'}`}>
                      {c.onSale && <span className="font-semibold">On sale · ৳{c.price}</span>}
                      <span>{c.days ?? 0} day{c.days === 1 ? '' : 's'}</span>
                      <span>{c.students ?? 0} student{c.students === 1 ? '' : 's'}</span>
                      <span>{c.questions ?? 0} questions</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </aside>

        {/* Selected course */}
        <section className="min-w-0">
          {!detail ? (
            <div className="flex justify-center py-20">
              {selected ? <Loader2 className="h-8 w-8 animate-spin text-shonar" aria-label="Loading" /> : <p className="text-ink/60">Create your first course.</p>}
            </div>
          ) : (
            <CourseDetail key={detail.course.id} detail={detail} busy={busy} run={run} onDeleted={() => { setSelected(null); loadList(); }} />
          )}
        </section>
      </div>

      {creating && (
        <NewCourseDialog
          onClose={() => setCreating(false)}
          onCreated={async (c) => {
            setCreating(false);
            setNotice(`“${c.title}” created as a draft. Add its days below, then upload materials in Class materials.`);
            await loadList(c.id);
          }}
        />
      )}
    </div>
  );
}

function StatusPill({ status, builtin, inverted = false }: { status: CourseRow['status']; builtin: boolean; inverted?: boolean }) {
  if (builtin) return <span className={`pill shrink-0 text-xs ${inverted ? 'bg-white/15 text-white' : 'bg-ink/5 text-ink/70'}`}><Lock className="h-3 w-3" aria-hidden="true" /> Built-in</span>;
  if (status === 'draft') return <span className={`pill shrink-0 text-xs ${inverted ? 'bg-white/15 text-white' : 'bg-amber-100 text-amber-900'}`}><EyeOff className="h-3 w-3" aria-hidden="true" /> Draft</span>;
  return <span className={`pill shrink-0 text-xs ${inverted ? 'bg-white/15 text-white' : 'bg-mint text-shonar'}`}><CheckCircle2 className="h-3 w-3" aria-hidden="true" /> Published</span>;
}

// ------------------------------------------------------------------ create

function NewCourseDialog({ onClose, onCreated }: { onClose: () => void; onCreated: (c: CourseRow) => void }) {
  const [form, setForm] = useState({ title: '', titleBn: '', description: '', days: '7' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const r = await staffApi<{ course: CourseRow }>('/api/lms/admin/courses', {
        method: 'POST',
        body: { title: form.title, titleBn: form.titleBn, description: form.description, days: Number(form.days || 0) },
      });
      onCreated(r.course);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create the course');
      setBusy(false);
    }
  };

  return (
    <Dialog title="New course" onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <Field label="Course name (English)" hint="Shown in the staff portal and certificates of this course.">
          <input className="form-field" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} maxLength={150} placeholder="e.g. Graphic Design Basics" autoFocus />
        </Field>
        <Field label="Course name (Bangla)" hint="Shown to students.">
          <input className="form-field font-bangla" value={form.titleBn} onChange={(e) => setForm({ ...form, titleBn: e.target.value })} maxLength={150} placeholder="যেমন: গ্রাফিক ডিজাইন বেসিক" />
        </Field>
        <Field label="Short description (optional)">
          <textarea className="form-field" rows={2} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} maxLength={500} />
        </Field>
        <Field label="Number of class days to start with" hint="You can add, rename, reorder or remove days later.">
          <input className="form-field w-32" type="number" min={0} max={60} value={form.days} onChange={(e) => setForm({ ...form, days: e.target.value })} />
        </Field>
        <p className="rounded-xl bg-cream p-3 text-sm text-ink/70">The course starts as a <strong>draft</strong>: students cannot see it until you publish it.</p>
        {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p>}
        <div className="flex justify-end gap-3">
          <button type="button" className="brand-button-secondary px-5" onClick={onClose} disabled={busy}>Cancel</button>
          <button type="submit" className="brand-button-green px-6" disabled={busy || (!form.title.trim() && !form.titleBn.trim())}>
            {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />} Create course
          </button>
        </div>
      </form>
    </Dialog>
  );
}

// ------------------------------------------------------------------ detail

function CourseDetail({
  detail,
  busy,
  run,
  onDeleted,
}: {
  detail: Detail;
  busy: boolean;
  run: (fn: () => Promise<unknown>, ok: string) => Promise<boolean>;
  onDeleted: () => void;
}) {
  const { course, days } = detail;
  const [editInfo, setEditInfo] = useState(false);
  const [info, setInfo] = useState({ title: course.title, titleBn: course.titleBn, description: course.description });
  const [dayForm, setDayForm] = useState<{ id: number | null; form: DayForm } | null>(null);
  const students = detail.batches.reduce((s, b) => s + b.n, 0);
  const custom = !course.builtin;

  const saveInfo = async (e: FormEvent) => {
    e.preventDefault();
    if (await run(() => staffApi(`/api/lms/admin/courses/${course.id}`, { method: 'PATCH', body: info }), 'Course details saved.')) setEditInfo(false);
  };

  const setStatus = (status: 'draft' | 'published') =>
    run(
      () => staffApi(`/api/lms/admin/courses/${course.id}`, { method: 'PATCH', body: { status } }),
      status === 'published' ? 'Published: enrolled students now see this course in their portal.' : 'Back to draft: students no longer see this course.'
    );

  const remove = () => {
    const typed = window.prompt(`Delete “${course.title}” with all its days, materials and questions? This cannot be undone.\n\nType DELETE to confirm:`);
    if (typed !== 'DELETE') return;
    run(() => staffApi(`/api/lms/admin/courses/${course.id}`, { method: 'DELETE' }), 'Course deleted.').then((ok) => ok && onDeleted());
  };

  const saveDay = async (e: FormEvent) => {
    e.preventDefault();
    if (!dayForm) return;
    const f = dayForm.form;
    const body = {
      ...(custom ? { titleBn: f.titleBn, titleEn: f.titleEn } : {}),
      quizKind: f.quizKind,
      quizQuestions: Number(f.quizQuestions),
      quizMinutes: Number(f.quizMinutes),
      ...(dayForm.id ? { topics: f.topics ?? '' } : {}),
    };
    const ok = await run(
      () =>
        dayForm.id
          ? staffApi(`/api/lms/admin/days/${dayForm.id}`, { method: 'PATCH', body })
          : staffApi(`/api/lms/admin/courses/${course.id}/days`, { method: 'POST', body }),
      dayForm.id ? 'Day saved.' : 'Day added.'
    );
    if (ok) setDayForm(null);
  };

  const move = (d: Day, direction: 'up' | 'down') =>
    run(() => staffApi(`/api/lms/admin/days/${d.id}/move`, { method: 'POST', body: { direction } }), `Day moved ${direction}.`);

  const removeDay = (d: Day) => {
    const extra = [d.slides && `${d.slides} slides`, d.videos && `${d.videos} videos`, d.files && `${d.files} files`, d.questionCount && `${d.questionCount} questions`].filter(Boolean).join(', ');
    if (!window.confirm(`Delete Day ${d.day} “${d.titleEn}”${extra ? ` and its ${extra}` : ''}? Later days move up by one.`)) return;
    run(() => staffApi(`/api/lms/admin/days/${d.id}`, { method: 'DELETE' }), `Day ${d.day} deleted.`);
  };

  const openMaterials = (d?: Day) => {
    rememberCourse(course.slug);
    if (d) window.sessionStorage.setItem('staff.day', String(d.id));
    window.location.hash = '#materials';
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="rounded-[1.75rem] border border-ink/10 bg-white p-5 sm:p-6">
        {!editInfo ? (
          <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-2xl font-bold">{course.title}</h2>
                <StatusPill status={course.status} builtin={course.builtin} />
              </div>
              <p className="font-bangla mt-1 text-lg text-ink/70">{course.titleBn}</p>
              {course.description && <p className="mt-2 max-w-2xl text-sm text-ink/70">{course.description}</p>}
              <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm text-ink/60">
                <span>{days.length} days</span>
                <span>{students} student{students === 1 ? '' : 's'}{detail.batches.length ? ` in ${detail.batches.map((b) => b.batch).join(', ')}` : ''}</span>
                {course.createdBy && <span>Created by {course.createdBy}</span>}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {custom && (
                <button type="button" className="brand-button-secondary px-4 py-2 text-sm" onClick={() => setEditInfo(true)} disabled={busy}>
                  <Pencil className="h-4 w-4" aria-hidden="true" /> Edit details
                </button>
              )}
              {custom && course.status === 'draft' && (
                <button type="button" className="brand-button-green px-4 py-2 text-sm" onClick={() => setStatus('published')} disabled={busy || !days.length}>
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" /> Publish
                </button>
              )}
              {custom && course.status === 'published' && (
                <button type="button" className="brand-button-secondary px-4 py-2 text-sm" onClick={() => setStatus('draft')} disabled={busy}>
                  <EyeOff className="h-4 w-4" aria-hidden="true" /> Unpublish
                </button>
              )}
              <button type="button" className="brand-button-primary px-4 py-2 text-sm" onClick={() => openMaterials()} disabled={!days.length}>
                <Presentation className="h-4 w-4" aria-hidden="true" /> Class materials
              </button>
              {custom && (
                <button type="button" className="brand-button-secondary px-4 py-2 text-sm text-red-700" onClick={remove} disabled={busy || students > 0} title={students ? 'Remove its students first' : undefined}>
                  <Trash2 className="h-4 w-4" aria-hidden="true" /> Delete
                </button>
              )}
            </div>
          </div>
        ) : (
          <form onSubmit={saveInfo} className="grid gap-4 md:grid-cols-2">
            <Field label="Course name (English)">
              <input className="form-field" value={info.title} onChange={(e) => setInfo({ ...info, title: e.target.value })} maxLength={150} />
            </Field>
            <Field label="Course name (Bangla)">
              <input className="form-field font-bangla" value={info.titleBn} onChange={(e) => setInfo({ ...info, titleBn: e.target.value })} maxLength={150} />
            </Field>
            <div className="md:col-span-2">
              <Field label="Short description">
                <textarea className="form-field" rows={2} value={info.description} onChange={(e) => setInfo({ ...info, description: e.target.value })} maxLength={500} />
              </Field>
            </div>
            <div className="flex gap-3 md:col-span-2">
              <button type="submit" className="brand-button-green px-5" disabled={busy}>Save</button>
              <button type="button" className="brand-button-secondary px-5" onClick={() => { setEditInfo(false); setInfo({ title: course.title, titleBn: course.titleBn, description: course.description }); }}>Cancel</button>
            </div>
          </form>
        )}
        {course.builtin && (
          <p className="mt-4 rounded-xl bg-cream p-3 text-sm text-ink/70">
            This course comes with the website: its days, lab text and question bank load from the course files. You can still change each day’s quiz settings here and upload slides, files and videos in Class materials.
          </p>
        )}
        {custom && course.status === 'draft' && (
          <p className="mt-4 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
            Draft — students cannot see this course yet. Steps: 1) add days, 2) upload slides/files/videos and write the lab &amp; quiz questions in Class materials, 3) add students (Students &amp; results), 4) Publish, 5) open days in Days &amp; quizzes.
          </p>
        )}
      </div>

      {/* Batches of this course */}
      <div className="rounded-[1.75rem] border border-ink/10 bg-white p-5 sm:p-6">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-lg font-bold">Batches ({detail.batches.length})</h3>
          <a href="#batches" onClick={() => rememberCourse(course.slug)} className="brand-button-secondary px-4 py-2 text-sm">Manage batches</a>
        </div>
        {detail.batches.length ? (
          <ul className="flex flex-wrap gap-2">
            {detail.batches.map((b) => (
              <li key={b.batch} className={`rounded-xl px-3 py-2 text-sm ring-1 ${b.is_current ? 'bg-mint ring-shonar' : 'ring-ink/10'}`}>
                <span className="font-semibold">{b.batch}</span>
                <span className="ml-2 text-xs text-ink/60">{b.n} student{b.n === 1 ? '' : 's'}{b.is_current ? ' · current' : ''}{b.admission_open ? '' : ' · closed'}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">No batches yet. Students can only be added to (or buy into) a batch of this course — create one on the Batches page.</p>
        )}
      </div>

      {custom && <CourseSales key={`${course.id}-${course.updatedAt}`} course={course} batches={detail.batches} busy={busy} run={run} isAdmin />}

      {/* Days */}
      <div className="rounded-[1.75rem] border border-ink/10 bg-white p-5 sm:p-6">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-lg font-bold">Class days</h3>
          {custom && (
            <button type="button" className="brand-button-green px-4 py-2 text-sm" onClick={() => setDayForm({ id: null, form: { ...emptyDay, titleEn: `Day ${days.length + 1}`, titleBn: `দিন ${days.length + 1}` } })} disabled={busy}>
              <Plus className="h-4 w-4" aria-hidden="true" /> Add day
            </button>
          )}
        </div>

        {!days.length ? (
          <p className="rounded-xl bg-cream p-6 text-center text-ink/60">No days yet. Click “Add day”.</p>
        ) : (
          <ol className="space-y-2">
            {days.map((d, i) => {
              const quizWarn = d.quizKind === 'daily' && d.questionCount === 0;
              return (
                <li key={d.id} className="flex flex-col gap-3 rounded-2xl border border-ink/10 p-4 md:flex-row md:items-center">
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-mint font-bold text-shonar">{d.day}</span>
                  <div className="min-w-0 flex-1">
                    <p className="font-bold">{d.titleEn}</p>
                    <p className="font-bangla text-sm text-ink/60">{d.titleBn}</p>
                    {!!d.topics?.length && <p className="mt-1 flex flex-wrap gap-1">{d.topics.map((t) => <span key={t} className="rounded-full bg-cream px-2 py-0.5 text-xs text-ink/70 ring-1 ring-ink/10">{t}</span>)}</p>}
                    <p className="mt-1.5 flex flex-wrap gap-1.5 text-xs">
                      <span className={`pill ${d.quizKind === 'none' ? 'bg-ink/5 text-ink/60' : 'bg-sunrise/30 text-ink'}`}>{quizLabel(d.quizKind, d.quizQuestions, d.quizMinutes)}</span>
                      {d.quizKind !== 'none' && <span className={`pill ${quizWarn ? 'bg-red-50 text-red-800' : 'bg-mint text-shonar'}`}><HelpCircle className="h-3 w-3" aria-hidden="true" />{d.questionCount} in bank</span>}
                      {d.slides > 0 && <span className="pill bg-mint text-shonar"><Presentation className="h-3 w-3" aria-hidden="true" />{d.slides} slides</span>}
                      {d.videos > 0 && <span className="pill bg-mint text-shonar"><PlayCircle className="h-3 w-3" aria-hidden="true" />{d.videos} videos</span>}
                      {d.files > 0 && <span className="pill bg-mint text-shonar"><FileText className="h-3 w-3" aria-hidden="true" />{d.files} files</span>}
                      {(d.hasGuide || d.hasPractice) && <span className="pill bg-mint text-shonar"><BookOpen className="h-3 w-3" aria-hidden="true" />{[d.hasGuide && 'lab', d.hasPractice && 'practice'].filter(Boolean).join(' + ')}</span>}
                      {d.attempts > 0 && <span className="pill bg-ink/5 text-ink/60"><Users className="h-3 w-3" aria-hidden="true" />{d.attempts} attempts</span>}
                    </p>
                    {quizWarn && <p className="mt-1 text-xs text-red-700">This day has a quiz but no questions yet — add them in Class materials → Quiz questions.</p>}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    <button type="button" className="brand-button-secondary px-3 py-1.5 text-xs" onClick={() => openMaterials(d)}>
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" /> Materials
                    </button>
                    <button
                      type="button"
                      className="brand-button-secondary px-3 py-1.5 text-xs"
                      disabled={busy}
                      onClick={() => setDayForm({ id: d.id, form: { titleBn: d.titleBn, titleEn: d.titleEn, quizKind: d.quizKind, quizQuestions: String(d.quizQuestions), quizMinutes: String(d.quizMinutes), topics: (d.topics ?? []).join(', ') } })}
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" /> Edit
                    </button>
                    {custom && (
                      <>
                        <button type="button" className="brand-button-secondary px-2.5 py-1.5 text-xs" onClick={() => move(d, 'up')} disabled={busy || i === 0} aria-label={`Move day ${d.day} up`}>
                          <ArrowUp className="h-3.5 w-3.5" />
                        </button>
                        <button type="button" className="brand-button-secondary px-2.5 py-1.5 text-xs" onClick={() => move(d, 'down')} disabled={busy || i === days.length - 1} aria-label={`Move day ${d.day} down`}>
                          <ArrowDown className="h-3.5 w-3.5" />
                        </button>
                        <button type="button" className="brand-button-secondary px-2.5 py-1.5 text-xs text-red-700" onClick={() => removeDay(d)} disabled={busy || d.attempts > 0} aria-label={`Delete day ${d.day}`} title={d.attempts ? 'Students have taken this quiz' : undefined}>
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </>
                    )}
                  </div>
                </li>
              );
            })}
          </ol>
        )}
      </div>

      {dayForm && (
        <Dialog title={dayForm.id ? 'Edit day' : `Add day ${days.length + 1}`} onClose={() => setDayForm(null)}>
          <form onSubmit={saveDay} className="space-y-4">
            {custom ? (
              <>
                <Field label="Day title (English)">
                  <input className="form-field" value={dayForm.form.titleEn} maxLength={200} onChange={(e) => setDayForm({ ...dayForm, form: { ...dayForm.form, titleEn: e.target.value } })} autoFocus />
                </Field>
                <Field label="Day title (Bangla, shown to students)">
                  <input className="form-field font-bangla" value={dayForm.form.titleBn} maxLength={200} onChange={(e) => setDayForm({ ...dayForm, form: { ...dayForm.form, titleBn: e.target.value } })} />
                </Field>
              </>
            ) : (
              <p className="rounded-xl bg-cream p-3 text-sm text-ink/70">{dayForm.form.titleEn} — only the quiz settings of a built-in course can be changed.</p>
            )}
            <Field label="Quiz">
              <select className="form-field" value={dayForm.form.quizKind} onChange={(e) => setDayForm({ ...dayForm, form: { ...dayForm.form, quizKind: e.target.value as QuizKind } })}>
                <option value="none">No quiz this day</option>
                <option value="daily">Daily quiz (questions from this day)</option>
                <option value="final">Final exam (questions from every day)</option>
              </select>
            </Field>
            {dayForm.form.quizKind !== 'none' && (
              <div className="grid grid-cols-2 gap-4">
                <Field label="Questions per student">
                  <input className="form-field" type="number" min={1} max={100} value={dayForm.form.quizQuestions} onChange={(e) => setDayForm({ ...dayForm, form: { ...dayForm.form, quizQuestions: e.target.value } })} />
                </Field>
                <Field label="Time (minutes)">
                  <input className="form-field" type="number" min={1} max={300} value={dayForm.form.quizMinutes} onChange={(e) => setDayForm({ ...dayForm, form: { ...dayForm.form, quizMinutes: e.target.value } })} />
                </Field>
              </div>
            )}
            {dayForm.id && (
              <Field label="Topics (optional, comma separated)">
                <input className="form-field" value={dayForm.form.topics ?? ''} maxLength={300} placeholder="e.g. Files, Folders, Shortcuts" onChange={(e) => setDayForm({ ...dayForm, form: { ...dayForm.form, topics: e.target.value } })} />
              </Field>
            )}
            {dayForm.form.quizKind !== 'none' && (
              <p className="text-xs text-ink/60">Each student gets this many questions picked at random from the bank (mixing easy, medium and hard). Add more questions than this so students get different sets.</p>
            )}
            <div className="flex justify-end gap-3">
              <button type="button" className="brand-button-secondary px-5" onClick={() => setDayForm(null)} disabled={busy}>Cancel</button>
              <button type="submit" className="brand-button-green px-6" disabled={busy}>
                {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />} {dayForm.id ? 'Save' : 'Add day'}
              </button>
            </div>
          </form>
        </Dialog>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ bits

export function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-semibold">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-ink/55">{hint}</span>}
    </label>
  );
}

export function Dialog({ title, onClose, children, wide = false }: { title: string; onClose: () => void; children: React.ReactNode; wide?: boolean }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-ink/50 p-0 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label={title}>
      <div className={`max-h-[92vh] w-full overflow-y-auto rounded-t-[1.75rem] bg-white p-6 shadow-2xl sm:rounded-[1.75rem] ${wide ? 'max-w-3xl' : 'max-w-lg'}`}>
        <div className="mb-5 flex items-center justify-between gap-3">
          <h2 className="text-xl font-bold">{title}</h2>
          <button type="button" className="rounded-full p-2 hover:bg-mint" onClick={onClose} aria-label="Close">
            <X className="h-5 w-5" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
