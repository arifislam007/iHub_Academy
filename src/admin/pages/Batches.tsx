import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { CalendarPlus, CalendarRange, CheckCircle2, Clock, DoorClosed, DoorOpen, Loader2, Pencil, Star, Trash2, Users, X } from 'lucide-react';
import { staffApi } from '../api';
import { CoursePicker, useCourses } from '../courses';

type Batch = {
  id: number;
  code: string;
  batchNo: string;
  startDate: string | null;
  endDate: string | null;
  seats: number;
  classTime: string;
  orientationTime: string;
  admissionOpen: boolean;
  isCurrent: boolean;
  registrations: number;
  admitted: number;
  enrolled: number;
  certificates: number;
};

type Form = {
  startDate: string;
  endDate: string;
  seats: string;
  batchNo: string;
  classTime: string;
  orientationTime: string;
  admissionOpen: boolean;
  makeCurrent: boolean;
  code?: string;
};

/** Words that depend on the course: the free course's current batch is on the website; others' is where online buyers go. */
type Ctx = { courseId: number; builtin: boolean; title: string };

const fmtDate = (d: string | null) =>
  d ? new Date(`${d}T00:00:00+06:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Dhaka' }) : '—';

const days = (a: string | null, b: string | null) =>
  a && b ? Math.round((Date.parse(b) - Date.parse(a)) / 86400000) + 1 : null;

function nextBatchNo(batches: Batch[]) {
  const nums = batches.map((b) => Number(b.batchNo)).filter((n) => Number.isInteger(n));
  const next = (nums.length ? Math.max(...nums) : 0) + 1;
  return String(next).padStart(2, '0');
}

export function Batches() {
  const { courses, course, slug, setSlug } = useCourses();
  const [batches, setBatches] = useState<Batch[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<number | null>(null);

  const load = useCallback(async () => {
    if (!course) return;
    try {
      const r = await staffApi<{ batches: Batch[] }>(`/api/free-course/admin/batches?course=${course.id}`);
      setBatches(r.batches);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load');
    }
  }, [course?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    load();
  }, [load]);

  const run = async (fn: () => Promise<{ batches: Batch[] } | void>, ok: string) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const r = await fn();
      if (r?.batches) setBatches(r.batches);
      setNotice(ok);
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Action failed');
      return false;
    } finally {
      setBusy(false);
    }
  };

  const current = batches.find((b) => b.isCurrent);
  const others = batches.filter((b) => !b.isCurrent);
  if (!course) return null;
  const ctx: Ctx = { courseId: course.id, builtin: course.builtin, title: course.title };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <CoursePicker courses={courses} slug={slug} onChange={(s) => { setBatches([]); setEditing(null); setSlug(s); }} />
        <p className="text-sm text-ink/60">Each batch belongs to one course. A course can have many batches.</p>
      </div>
      {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      {notice && <p role="status" className="rounded-xl border border-shonar/30 bg-mint p-3 text-sm">{notice}</p>}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] xl:items-start">
        <div className="space-y-6">
          {current ? (
            <BatchCard
              ctx={ctx}
              batch={current}
              busy={busy}
              editing={editing === current.id}
              onEdit={() => setEditing(editing === current.id ? null : current.id)}
              run={run}
              onSaved={() => setEditing(null)}
            />
          ) : (
            <p className="rounded-[1.75rem] border border-amber-200 bg-amber-50 p-6 text-amber-900">
              {batches.length ? 'No current batch.' : `“${course.title}” has no batches yet.`} Create one and tick “Make it the current batch”{ctx.builtin ? '' : ' — online buyers join the current batch'}.
            </p>
          )}

          {others.length > 0 && (
            <section>
              <h2 className="mb-3 text-lg font-bold">Other batches</h2>
              <div className="space-y-4">
                {others.map((b) => (
                  <BatchCard
                    key={b.id}
                    ctx={ctx}
                    batch={b}
                    busy={busy}
                    editing={editing === b.id}
                    onEdit={() => setEditing(editing === b.id ? null : b.id)}
                    run={run}
                    onSaved={() => setEditing(null)}
                  />
                ))}
              </div>
            </section>
          )}
        </div>

        <CreateBatch key={ctx.courseId} ctx={ctx} batches={batches} busy={busy} run={run} />
      </div>
    </div>
  );
}

type RunFn = (fn: () => Promise<{ batches: Batch[] } | void>, ok: string) => Promise<boolean>;

function BatchCard({ ctx, batch: b, busy, editing, onEdit, run, onSaved }: {
  ctx: Ctx;
  batch: Batch;
  busy: boolean;
  editing: boolean;
  onEdit: () => void;
  run: RunFn;
  onSaved: () => void;
}) {
  const pct = Math.min(100, Math.round((b.admitted / Math.max(b.seats, 1)) * 100));
  const length = days(b.startDate, b.endDate);
  return (
    <section className={`overflow-hidden rounded-[1.75rem] border bg-white ${b.isCurrent ? 'border-shonar shadow-[0_24px_60px_-36px_rgba(11,110,79,0.8)]' : 'border-ink/10'}`}>
      <div className={`flex flex-col gap-4 p-5 sm:flex-row sm:items-start sm:justify-between sm:p-6 ${b.isCurrent ? 'bg-shonar text-white' : ''}`}>
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-xl font-bold">Batch {b.batchNo}</h3>
            {b.isCurrent && <span className="pill bg-sunrise text-ink"><Star className="h-3.5 w-3.5" aria-hidden="true" /> Current</span>}
            <span className={`pill ${b.admissionOpen ? (b.isCurrent ? 'bg-white/20 text-white' : 'bg-mint text-shonar') : 'bg-red-50 text-red-700'}`}>
              {b.admissionOpen ? 'Admission open' : 'Admission closed'}
            </span>
          </div>
          <p className={`mt-1 text-sm ${b.isCurrent ? 'text-white/80' : 'text-ink/60'}`}>Code {b.code}</p>
          <p className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1">
            <span className="flex items-center gap-1.5 font-semibold"><CalendarRange className="h-4 w-4" aria-hidden="true" /> {fmtDate(b.startDate)} → {fmtDate(b.endDate)}{length ? ` · ${length} days` : ''}</span>
            <span className={`font-bangla flex items-center gap-1.5 text-sm ${b.isCurrent ? 'text-white/85' : 'text-ink/70'}`}><Clock className="h-4 w-4" aria-hidden="true" /> {b.classTime}</span>
          </p>
        </div>
        {ctx.builtin && <div className="w-full shrink-0 sm:w-56">
          <div className="mb-1.5 flex justify-between text-sm">
            <span className={b.isCurrent ? 'text-white/80' : 'text-ink/60'}>Seats filled</span>
            <span className="font-bold">{b.admitted}/{b.seats}</span>
          </div>
          <div className={`h-2.5 overflow-hidden rounded-full ${b.isCurrent ? 'bg-white/20' : 'bg-ink/10'}`}>
            <div className={`h-full rounded-full ${b.isCurrent ? 'bg-sunrise' : 'bg-shonar'}`} style={{ width: `${pct}%` }} />
          </div>
          <p className={`mt-1 text-xs ${b.isCurrent ? 'text-white/75' : 'text-ink/50'}`}>{Math.max(b.seats - b.admitted, 0)} seats left</p>
        </div>}
      </div>

      <div className="grid grid-cols-2 divide-x divide-y divide-ink/5 border-t border-ink/10 text-center sm:grid-cols-4 sm:divide-y-0">
        {(ctx.builtin
          ? [['Registrations', b.registrations], ['Admitted (paid)', b.admitted], ['In learning portal', b.enrolled], ['Certificates', b.certificates]]
          : [['Students', b.enrolled], ['Certificates', b.certificates]]
        ).map(([label, n]) => (
          <div key={label as string} className="p-3">
            <p className="text-xl font-bold">{n}</p>
            <p className="text-xs text-ink/60">{label}</p>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap gap-2 border-t border-ink/10 p-4">
        <button type="button" className="brand-button-secondary px-4 py-2 text-sm" onClick={onEdit} disabled={busy}>
          {editing ? <X className="h-4 w-4" aria-hidden="true" /> : <Pencil className="h-4 w-4" aria-hidden="true" />} {editing ? 'Cancel' : 'Edit'}
        </button>
        <button
          type="button"
          className="brand-button-secondary px-4 py-2 text-sm"
          disabled={busy}
          onClick={() => run(
            () => staffApi(`/api/free-course/admin/batches/${b.id}`, { method: 'PATCH', body: { admissionOpen: !b.admissionOpen } }),
            b.admissionOpen ? `Admission closed for batch ${b.batchNo}.` : `Admission opened for batch ${b.batchNo}.`
          )}
        >
          {b.admissionOpen ? <DoorClosed className="h-4 w-4" aria-hidden="true" /> : <DoorOpen className="h-4 w-4" aria-hidden="true" />}
          {b.admissionOpen ? 'Close admission' : 'Open admission'}
        </button>
        {!b.isCurrent && (
          <button
            type="button"
            className="brand-button-green px-4 py-2 text-sm"
            disabled={busy}
            onClick={() => window.confirm(`Make batch ${b.batchNo} (${fmtDate(b.startDate)}) the current batch of “${ctx.title}”?\n\n${ctx.builtin ? 'New registrations will go to this batch and the website will show its date and seats.' : 'Students who buy this course online will join this batch.'}`) &&
              run(() => staffApi(`/api/free-course/admin/batches/${b.id}/current`, { method: 'POST' }), `Batch ${b.batchNo} is now the current batch.`)}
          >
            <Star className="h-4 w-4" aria-hidden="true" /> Make current
          </button>
        )}
        {!b.isCurrent && b.registrations === 0 && b.enrolled === 0 && b.certificates === 0 && (
          <button
            type="button"
            className="brand-button-secondary px-4 py-2 text-sm hover:border-red-300 hover:text-red-700"
            disabled={busy}
            onClick={() => window.confirm(`Delete empty batch ${b.batchNo} (${b.code})?`) &&
              run(() => staffApi(`/api/free-course/admin/batches/${b.id}`, { method: 'DELETE' }), `Batch ${b.code} deleted.`)}
          >
            <Trash2 className="h-4 w-4" aria-hidden="true" /> Delete
          </button>
        )}
      </div>

      {editing && <EditBatch batch={b} busy={busy} run={run} onSaved={onSaved} />}
    </section>
  );
}

function Fields({ form, set, idPrefix }: { form: Form; set: (patch: Partial<Form>) => void; idPrefix: string }) {
  const len = days(form.startDate || null, form.endDate || null);
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <div>
        <label className="mb-1.5 block text-sm font-semibold" htmlFor={`${idPrefix}-start`}>Start date (orientation)</label>
        <input id={`${idPrefix}-start`} type="date" className="form-field py-2.5" value={form.startDate} onChange={(e) => set({ startDate: e.target.value })} required />
      </div>
      <div>
        <label className="mb-1.5 block text-sm font-semibold" htmlFor={`${idPrefix}-end`}>End date</label>
        <input id={`${idPrefix}-end`} type="date" className="form-field py-2.5" value={form.endDate} min={form.startDate || undefined} onChange={(e) => set({ endDate: e.target.value })} />
        {len !== null && len > 0 && <p className="mt-1 text-xs text-ink/60">{len} days</p>}
      </div>
      <div>
        <label className="mb-1.5 block text-sm font-semibold" htmlFor={`${idPrefix}-seats`}>Seats</label>
        <input id={`${idPrefix}-seats`} type="number" min={1} max={1000} className="form-field py-2.5" value={form.seats} onChange={(e) => set({ seats: e.target.value })} required />
      </div>
      <div>
        <label className="mb-1.5 block text-sm font-semibold" htmlFor={`${idPrefix}-no`}>Batch no (on certificates)</label>
        <input id={`${idPrefix}-no`} className="form-field py-2.5" maxLength={10} value={form.batchNo} onChange={(e) => set({ batchNo: e.target.value })} required />
      </div>
      <div>
        <label className="mb-1.5 block text-sm font-semibold" htmlFor={`${idPrefix}-class`}>Class time (shown on the website)</label>
        <input id={`${idPrefix}-class`} className="form-field font-bangla py-2.5" maxLength={80} value={form.classTime} onChange={(e) => set({ classTime: e.target.value })} placeholder="সকাল ১০টা – দুপুর ১২টা" />
      </div>
      <div>
        <label className="mb-1.5 block text-sm font-semibold" htmlFor={`${idPrefix}-ori`}>Orientation time</label>
        <input id={`${idPrefix}-ori`} className="form-field font-bangla py-2.5" maxLength={40} value={form.orientationTime} onChange={(e) => set({ orientationTime: e.target.value })} placeholder="সকাল ১০টায়" />
      </div>
      <label className="flex items-center gap-2 text-sm font-semibold sm:col-span-2">
        <input type="checkbox" className="h-5 w-5 accent-[var(--brand-green)]" checked={form.admissionOpen} onChange={(e) => set({ admissionOpen: e.target.checked })} />
        Admission open (students can register for this batch)
      </label>
    </div>
  );
}

function EditBatch({ batch: b, busy, run, onSaved }: { batch: Batch; busy: boolean; run: RunFn; onSaved: () => void }) {
  const [form, setForm] = useState<Form>({
    startDate: b.startDate || '',
    endDate: b.endDate || '',
    seats: String(b.seats),
    batchNo: b.batchNo,
    classTime: b.classTime,
    orientationTime: b.orientationTime,
    admissionOpen: b.admissionOpen,
    makeCurrent: false,
  });
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const ok = await run(
      () => staffApi(`/api/free-course/admin/batches/${b.id}`, {
        method: 'PATCH',
        body: {
          startDate: form.startDate, endDate: form.endDate || null, seats: Number(form.seats), batchNo: form.batchNo,
          classTime: form.classTime, orientationTime: form.orientationTime, admissionOpen: form.admissionOpen,
        },
      }),
      `Batch ${form.batchNo} saved.`
    );
    if (ok) onSaved();
  };
  return (
    <form onSubmit={submit} className="space-y-4 border-t border-ink/10 bg-cream/60 p-5 sm:p-6">
      <Fields form={form} set={(p) => setForm((f) => ({ ...f, ...p }))} idPrefix={`edit-${b.id}`} />
      {b.registrations > 0 && (
        <p className="text-xs text-ink/60">The batch code ({b.code}) stays the same so existing registrations stay in this batch. Certificates use the start date and batch no as saved here.</p>
      )}
      <button type="submit" className="brand-button-green px-6 py-2.5 text-sm" disabled={busy}>
        {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />} Save changes
      </button>
    </form>
  );
}

function CreateBatch({ ctx, batches, busy, run }: { ctx: Ctx; batches: Batch[]; busy: boolean; run: RunFn }) {
  const suggestedNo = useMemo(() => nextBatchNo(batches), [batches]);
  const empty = (): Form => ({
    startDate: '', endDate: '', seats: String(batches.find((b) => b.isCurrent)?.seats ?? 24), batchNo: '',
    classTime: 'সকাল ১০টা – দুপুর ১২টা', orientationTime: 'সকাল ১০টায়', admissionOpen: true, makeCurrent: false, code: '',
  });
  const [form, setForm] = useState<Form>(empty);
  const no = form.batchNo || suggestedNo;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const ok = await run(
      () => staffApi('/api/free-course/admin/batches', {
        method: 'POST',
        body: {
          courseId: ctx.courseId, code: form.code?.trim() || undefined,
          startDate: form.startDate, endDate: form.endDate || null, seats: Number(form.seats), batchNo: no,
          classTime: form.classTime, orientationTime: form.orientationTime, admissionOpen: form.admissionOpen, makeCurrent: form.makeCurrent,
        },
      }),
      form.makeCurrent
        ? `Batch ${no} created for “${ctx.title}” and is now its current batch.`
        : `Batch ${no} created for “${ctx.title}”. Click “Make current” on it when new students should go there.`
    );
    if (ok) setForm(empty());
  };

  return (
    <form onSubmit={submit} className="space-y-5 rounded-[1.75rem] border border-ink/10 bg-white p-6 xl:sticky xl:top-8">
      <div>
        <h2 className="flex items-center gap-2 text-lg font-bold"><CalendarPlus className="h-5 w-5 text-shonar" aria-hidden="true" /> New batch for {ctx.title}</h2>
        <p className="mt-1 text-sm text-ink/60">{ctx.builtin ? 'Set up the next batch. Students see its date, time and seats on the website once it is the current batch.' : 'Students you add and online buyers are placed in a batch of this course.'}</p>
      </div>
      <Fields form={{ ...form, batchNo: no }} set={(p) => setForm((f) => ({ ...f, ...p }))} idPrefix="new" />
      <div>
        <label className="mb-1.5 block text-sm font-semibold" htmlFor="new-code">Batch name (optional)</label>
        <input id="new-code" className="form-field py-2.5" maxLength={20} value={form.code ?? ''} onChange={(e) => setForm((f) => ({ ...f, code: e.target.value }))} placeholder={form.startDate || 'e.g. GD-JAN27'} />
        <p className="mt-1 text-xs text-ink/60">Leave empty to use the start date. Names are unique across all courses and cannot be changed later.</p>
      </div>
      <label className="flex items-start gap-2 rounded-2xl bg-mint/60 p-3 text-sm">
        <input type="checkbox" className="mt-0.5 h-5 w-5 accent-[var(--brand-green)]" checked={form.makeCurrent} onChange={(e) => setForm((f) => ({ ...f, makeCurrent: e.target.checked }))} />
        <span>
          <span className="font-semibold">Make it the current batch now</span>
          <span className="block text-ink/60">{ctx.builtin ? 'New registrations go to it and the website shows it.' : 'Online buyers of this course join it.'} {batches.some((b) => b.isCurrent) ? 'Leave unticked to prepare it in advance.' : 'This course has no current batch, so the new batch becomes current anyway.'}</span>
        </span>
      </label>
      <button type="submit" className="brand-button-green w-full" disabled={busy || !form.startDate || !form.seats}>
        {busy ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" /> : <CheckCircle2 className="h-5 w-5" aria-hidden="true" />} Create batch {no}
      </button>
      <p className="flex gap-2 text-xs text-ink/60"><Users className="h-4 w-4 shrink-0" aria-hidden="true" /> Each student’s registration stays in the batch they signed up for. The learning portal, quiz windows and results are kept separately per batch.</p>
    </form>
  );
}
