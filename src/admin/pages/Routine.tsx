import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { CalendarPlus, ChevronLeft, ChevronRight, ExternalLink, Loader2, MapPin, Pencil, Trash2, Undo2, Video, X, XCircle } from 'lucide-react';
import { staffApi } from '../api';
import { CoursePicker, useCourses } from '../courses';

type Session = {
  id: number;
  courseId: number;
  courseTitle: string;
  batch: string;
  moduleId: number | null;
  day: number | null;
  dayTitle: string | null;
  title: string | null;
  startsAt: string;
  endsAt: string;
  mode: 'onsite' | 'online';
  room: string | null;
  meetingUrl: string | null;
  trainerId: number | null;
  trainer: string | null;
  seriesId: string | null;
  cancelled: boolean;
  note: string | null;
};
type Day = { id: number; day: number; titleBn: string; titleEn: string };

// Bangladesh time helpers (the API stores real instants; staff work in Dhaka time)
const DHAKA = 6 * 3600e3;
const bdDate = (d: Date) => new Date(d.getTime() + DHAKA).toISOString().slice(0, 10);
const bdHM = (iso: string) => new Date(new Date(iso).getTime() + DHAKA).toISOString().slice(11, 16);
const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T00:00:00Z`) + n * 86400e3).toISOString().slice(0, 10);
/** Saturday that starts the week (Bangladesh weeks start on Saturday) */
const weekStart = (date: string) => addDays(date, -((new Date(`${date}T00:00:00Z`).getUTCDay() + 1) % 7));
const dayLabel = (date: string) => new Date(`${date}T00:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'short', timeZone: 'UTC' });
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const fmt12 = (hm: string) => {
  const [h, m] = hm.split(':').map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
};

type Form = {
  id: number | null;
  seriesId: string | null;
  date: string;
  start: string;
  end: string;
  moduleId: string;
  title: string;
  mode: 'onsite' | 'online';
  room: string;
  meetingUrl: string;
  trainerId: string;
  note: string;
  repeat: number[];
  repeatUntil: string;
  applyToFollowing: boolean;
};

const emptyForm = (date: string): Form => ({
  id: null, seriesId: null, date, start: '18:00', end: '19:30', moduleId: '', title: '', mode: 'onsite', room: '', meetingUrl: '',
  trainerId: '', note: '', repeat: [], repeatUntil: '', applyToFollowing: false,
});

/** Weekly class routine of one batch: add, repeat, edit, cancel or delete classes. */
export function Routine() {
  const { courses, course, slug, setSlug, error: coursesError } = useCourses();
  const [batches, setBatches] = useState<string[]>([]);
  const [batch, setBatch] = useState('');
  const [days, setDays] = useState<Day[]>([]);
  const [week, setWeek] = useState(() => weekStart(bdDate(new Date())));
  const [sessions, setSessions] = useState<Session[]>([]);
  const [trainers, setTrainers] = useState<{ id: number; name: string }[]>([]);
  const [form, setForm] = useState<Form | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Batches and days of the picked course
  useEffect(() => {
    if (!course) return;
    staffApi<{ batches: { batch: string; is_current: boolean }[]; days: Day[] }>(`/api/lms/admin/courses/${course.id}`)
      .then((r) => {
        setBatches(r.batches.map((b) => b.batch));
        setBatch((cur) => (r.batches.some((b) => b.batch === cur) ? cur : r.batches.find((b) => b.is_current)?.batch ?? r.batches[0]?.batch ?? ''));
        setDays(r.days);
      })
      .catch((e) => setError(e instanceof Error ? e.message : 'Could not load the course.'));
  }, [course]);

  const load = useCallback(async () => {
    if (!course || !batch) return setSessions([]);
    try {
      const r = await staffApi<{ sessions: Session[]; trainers: { id: number; name: string }[] }>(
        `/api/lms/admin/sessions?course=${course.id}&batch=${encodeURIComponent(batch)}&from=${week}&to=${addDays(week, 6)}`
      );
      setSessions(r.sessions);
      setTrainers(r.trainers);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load the routine.');
    }
  }, [course, batch, week]);

  useEffect(() => {
    load();
  }, [load]);

  const byDate = useMemo(() => {
    const map = new Map<string, Session[]>();
    for (let i = 0; i < 7; i++) map.set(addDays(week, i), []);
    for (const s of sessions) map.get(bdDate(new Date(s.startsAt)))?.push(s);
    return map;
  }, [sessions, week]);

  const run = async (fn: () => Promise<string | void>) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const msg = await fn();
      if (msg) setNotice(msg);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Action failed');
    } finally {
      setBusy(false);
    }
  };

  const edit = (s: Session) =>
    setForm({
      id: s.id, seriesId: s.seriesId, date: bdDate(new Date(s.startsAt)), start: bdHM(s.startsAt), end: bdHM(s.endsAt),
      moduleId: s.moduleId ? String(s.moduleId) : '', title: s.title ?? '', mode: s.mode, room: s.room ?? '', meetingUrl: s.meetingUrl ?? '',
      trainerId: s.trainerId ? String(s.trainerId) : '', note: s.note ?? '', repeat: [], repeatUntil: '', applyToFollowing: false,
    });

  const save = (e: FormEvent) => {
    e.preventDefault();
    if (!form || !course) return;
    const body = {
      date: form.date, start: form.start, end: form.end, moduleId: form.moduleId ? Number(form.moduleId) : null, title: form.title,
      mode: form.mode, room: form.room, meetingUrl: form.meetingUrl, trainerId: form.trainerId ? Number(form.trainerId) : null, note: form.note,
    };
    run(async () => {
      if (form.id) {
        const r = await staffApi<{ updated: number }>(`/api/lms/admin/sessions/${form.id}`, { method: 'PATCH', body: { ...body, applyTo: form.applyToFollowing ? 'following' : 'one' } });
        setForm(null);
        return r.updated > 1 ? `Saved this class and ${r.updated - 1} later one(s) in the series.` : 'Class saved.';
      }
      const r = await staffApi<{ created: number }>('/api/lms/admin/sessions', {
        method: 'POST',
        body: { ...body, courseId: course.id, batch, repeatWeekdays: form.repeat, repeatUntil: form.repeat.length ? form.repeatUntil : undefined },
      });
      setWeek(weekStart(form.date));
      setForm(null);
      return r.created > 1 ? `${r.created} classes added.` : 'Class added.';
    });
  };

  const toggleCancel = (s: Session) =>
    run(async () => {
      await staffApi(`/api/lms/admin/sessions/${s.id}/cancel`, { method: 'POST', body: { cancelled: !s.cancelled } });
      return s.cancelled ? 'Class restored.' : 'Class cancelled — students see it as cancelled.';
    });

  const remove = (s: Session) =>
    run(async () => {
      let following = false;
      if (s.seriesId) {
        following = window.confirm(`This class repeats.\n\nOK = delete this class AND all later classes in the series\nCancel = choose “only this class” next`);
        if (!following && !window.confirm('Delete only this class?')) return;
      } else if (!window.confirm(`Delete the class on ${dayLabel(bdDate(new Date(s.startsAt)))} at ${fmt12(bdHM(s.startsAt))}?`)) {
        return;
      }
      const r = await staffApi<{ deleted: number }>(`/api/lms/admin/sessions/${s.id}${following ? '?applyTo=following' : ''}`, { method: 'DELETE' });
      return `${r.deleted} class(es) deleted.`;
    });

  const today = bdDate(new Date());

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
        <div className="flex items-center gap-1">
          <button type="button" className="brand-button-secondary px-3 py-2" onClick={() => setWeek(addDays(week, -7))} aria-label="Previous week"><ChevronLeft className="h-4 w-4" /></button>
          <button type="button" className="brand-button-secondary px-4 py-2 text-sm" onClick={() => setWeek(weekStart(today))}>This week</button>
          <button type="button" className="brand-button-secondary px-3 py-2" onClick={() => setWeek(addDays(week, 7))} aria-label="Next week"><ChevronRight className="h-4 w-4" /></button>
        </div>
        <span className="text-sm text-ink/60">{dayLabel(week)} – {dayLabel(addDays(week, 6))}</span>
        <button type="button" className="brand-button-green ml-auto px-5 py-2.5" onClick={() => setForm(emptyForm(week <= today && today <= addDays(week, 6) ? today : week))} disabled={!batch}>
          <CalendarPlus className="h-4 w-4" aria-hidden="true" /> Add class
        </button>
      </div>

      {(error || coursesError) && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error || coursesError}</p>}
      {notice && <p role="status" className="rounded-xl border border-shonar/30 bg-mint p-3 text-sm">{notice}</p>}
      {!courses.length && !coursesError && <p className="rounded-xl bg-cream p-4 text-sm text-ink/70">No courses available to you.</p>}

      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-7">
        {[...byDate.entries()].map(([date, list]) => (
          <section key={date} className={`rounded-2xl border p-3 ${date === today ? 'border-shonar bg-mint/40' : 'border-ink/10 bg-white'}`}>
            <h3 className="mb-2 text-sm font-bold">{dayLabel(date)}{date === today && <span className="ml-1 text-xs font-semibold text-shonar">· Today</span>}</h3>
            {list.length === 0 ? (
              <p className="text-xs text-ink/40">No class</p>
            ) : (
              <ul className="space-y-2">
                {list.map((s) => (
                  <li key={s.id} className={`rounded-xl border p-2.5 text-sm ${s.cancelled ? 'border-red-200 bg-red-50/60 opacity-75' : 'border-ink/10 bg-cream/50'}`}>
                    <p className={`font-bold ${s.cancelled ? 'line-through' : ''}`}>{fmt12(bdHM(s.startsAt))} – {fmt12(bdHM(s.endsAt))}</p>
                    <p className="text-xs text-ink/70">{s.title || (s.day ? `Day ${s.day}${s.dayTitle ? ` · ${s.dayTitle}` : ''}` : 'Class')}</p>
                    <p className="mt-1 flex items-center gap-1 text-xs text-ink/70">
                      {s.mode === 'online' ? <Video className="h-3.5 w-3.5 text-shonar" aria-hidden="true" /> : <MapPin className="h-3.5 w-3.5 text-shonar" aria-hidden="true" />}
                      {s.mode === 'online' ? (s.meetingUrl ? <a href={s.meetingUrl} target="_blank" rel="noopener noreferrer" className="text-shonar underline">Online link <ExternalLink className="inline h-3 w-3" /></a> : 'Online') : s.room || 'At the centre'}
                    </p>
                    {s.trainer && <p className="text-xs text-ink/60">{s.trainer}</p>}
                    {s.cancelled && <p className="mt-1 text-xs font-semibold text-red-700">Cancelled</p>}
                    <div className="mt-2 flex gap-1">
                      <button type="button" className="rounded-lg p-1.5 text-ink/60 hover:bg-white hover:text-shonar" onClick={() => edit(s)} disabled={busy} aria-label="Edit class"><Pencil className="h-3.5 w-3.5" /></button>
                      <button type="button" className="rounded-lg p-1.5 text-ink/60 hover:bg-white hover:text-ink" onClick={() => toggleCancel(s)} disabled={busy} aria-label={s.cancelled ? 'Restore class' : 'Cancel class'}>
                        {s.cancelled ? <Undo2 className="h-3.5 w-3.5" /> : <XCircle className="h-3.5 w-3.5" />}
                      </button>
                      <button type="button" className="rounded-lg p-1.5 text-ink/60 hover:bg-white hover:text-red-700" onClick={() => remove(s)} disabled={busy} aria-label="Delete class"><Trash2 className="h-3.5 w-3.5" /></button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        ))}
      </div>

      {form && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-ink/50 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-labelledby="class-form-title">
          <form onSubmit={save} className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-t-[1.75rem] bg-white p-6 shadow-2xl sm:rounded-[1.75rem]">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="class-form-title" className="text-lg font-bold">{form.id ? 'Edit class' : 'Add class'}</h2>
                <p className="text-sm text-ink/60">{course?.title} · batch {batch} · Bangladesh time</p>
              </div>
              <button type="button" className="rounded-full p-2 hover:bg-mint" onClick={() => setForm(null)} aria-label="Close"><X className="h-5 w-5" /></button>
            </div>
            <div className="mt-4 grid grid-cols-3 gap-3">
              <label className="col-span-3 text-sm font-semibold sm:col-span-1">Date<input type="date" className="form-field mt-1 py-2" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} required /></label>
              <label className="text-sm font-semibold">Start<input type="time" className="form-field mt-1 py-2" value={form.start} onChange={(e) => setForm({ ...form, start: e.target.value })} required /></label>
              <label className="text-sm font-semibold">End<input type="time" className="form-field mt-1 py-2" value={form.end} onChange={(e) => setForm({ ...form, end: e.target.value })} required /></label>
            </div>
            <label className="mt-3 block text-sm font-semibold">
              Course day <span className="font-normal text-ink/55">(optional)</span>
              <select className="form-field mt-1 py-2" value={form.moduleId} onChange={(e) => setForm({ ...form, moduleId: e.target.value })}>
                <option value="">—</option>
                {days.map((d) => <option key={d.id} value={d.id}>Day {d.day} · {d.titleEn || d.titleBn}</option>)}
              </select>
            </label>
            <label className="mt-3 block text-sm font-semibold">Title <span className="font-normal text-ink/55">(optional, e.g. “Revision” or “Exam”)</span><input className="form-field mt-1 py-2" value={form.title} maxLength={150} onChange={(e) => setForm({ ...form, title: e.target.value })} /></label>
            <fieldset className="mt-3">
              <legend className="text-sm font-semibold">Where</legend>
              <div className="mt-1 flex gap-2">
                {(['onsite', 'online'] as const).map((m) => (
                  <label key={m} className={`flex flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl border px-3 py-2 text-sm font-semibold ${form.mode === m ? 'border-shonar bg-mint text-shonar' : 'border-ink/15'}`}>
                    <input type="radio" name="mode" className="sr-only" checked={form.mode === m} onChange={() => setForm({ ...form, mode: m })} />
                    {m === 'onsite' ? <MapPin className="h-4 w-4" aria-hidden="true" /> : <Video className="h-4 w-4" aria-hidden="true" />}
                    {m === 'onsite' ? 'At the centre' : 'Online'}
                  </label>
                ))}
              </div>
            </fieldset>
            {form.mode === 'onsite' ? (
              <label className="mt-3 block text-sm font-semibold">Room <span className="font-normal text-ink/55">(optional)</span><input className="form-field mt-1 py-2" value={form.room} maxLength={100} onChange={(e) => setForm({ ...form, room: e.target.value })} placeholder="Lab 1" /></label>
            ) : (
              <label className="mt-3 block text-sm font-semibold">Meeting link<input className="form-field mt-1 py-2" type="url" value={form.meetingUrl} maxLength={500} onChange={(e) => setForm({ ...form, meetingUrl: e.target.value })} placeholder="https://meet.google.com/… or https://zoom.us/j/…" required /></label>
            )}
            <label className="mt-3 block text-sm font-semibold">
              Trainer <span className="font-normal text-ink/55">(optional)</span>
              <select className="form-field mt-1 py-2" value={form.trainerId} onChange={(e) => setForm({ ...form, trainerId: e.target.value })}>
                <option value="">—</option>
                {trainers.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </label>
            <label className="mt-3 block text-sm font-semibold">Note for students <span className="font-normal text-ink/55">(optional)</span><input className="form-field mt-1 py-2" value={form.note} maxLength={300} onChange={(e) => setForm({ ...form, note: e.target.value })} /></label>

            {!form.id ? (
              <fieldset className="mt-4 rounded-2xl bg-cream/70 p-3">
                <legend className="px-1 text-sm font-semibold">Repeat every week on <span className="font-normal text-ink/55">(optional)</span></legend>
                <div className="flex flex-wrap gap-1.5">
                  {[6, 0, 1, 2, 3, 4, 5].map((d) => (
                    <label key={d} className={`cursor-pointer rounded-full border px-3 py-1 text-xs font-semibold ${form.repeat.includes(d) ? 'border-shonar bg-shonar text-white' : 'border-ink/15 bg-white'}`}>
                      <input type="checkbox" className="sr-only" checked={form.repeat.includes(d)} onChange={(e) => setForm({ ...form, repeat: e.target.checked ? [...form.repeat, d] : form.repeat.filter((x) => x !== d) })} />
                      {WEEKDAYS[d]}
                    </label>
                  ))}
                </div>
                {form.repeat.length > 0 && (
                  <label className="mt-2 block text-sm font-semibold">Until<input type="date" className="form-field mt-1 py-2" value={form.repeatUntil} min={form.date} onChange={(e) => setForm({ ...form, repeatUntil: e.target.value })} required /></label>
                )}
              </fieldset>
            ) : form.seriesId ? (
              <label className="mt-4 flex items-start gap-2 rounded-2xl bg-cream/70 p-3 text-sm">
                <input type="checkbox" className="mt-0.5 h-4 w-4 accent-shonar" checked={form.applyToFollowing} onChange={(e) => setForm({ ...form, applyToFollowing: e.target.checked })} />
                <span>Also change the <b>later classes</b> in this series (time, place, trainer, title — their dates stay)</span>
              </label>
            ) : null}

            <div className="mt-5 flex gap-2">
              <button type="button" className="brand-button-secondary flex-1" onClick={() => setForm(null)}>Cancel</button>
              <button type="submit" className="brand-button-green flex-1" disabled={busy}>{busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />} {form.id ? 'Save' : 'Add'}</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
