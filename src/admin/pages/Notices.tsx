import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Eye, Loader2, Mail, Megaphone, Pencil, Pin, Plus, Trash2, X } from 'lucide-react';
import { staffApi } from '../api';
import type { CourseRow } from '../courses';

type Notice = {
  id: number;
  title: string;
  body: string;
  audience: 'all' | 'course' | 'batch';
  courseId: number | null;
  courseTitle: string | null;
  batch: string | null;
  pinned: boolean;
  publishAt: string;
  expiresAt: string | null;
  emailedAt: string | null;
  emailedCount: number;
  createdBy: string | null;
  reads: number;
};

type Form = { id: number | null; title: string; body: string; audience: Notice['audience']; courseId: string; batch: string; pinned: boolean; publishAt: string; expiresAt: string; email: boolean };

/** ISO → value for <input type="datetime-local"> in Bangladesh time, and back */
const toLocal = (iso: string | null) => (iso ? new Date(new Date(iso).getTime() + 6 * 3600e3).toISOString().slice(0, 16) : '');
const fromLocal = (v: string) => (v ? new Date(`${v}:00+06:00`).toISOString() : null);
const when = (iso: string) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Asia/Dhaka' });

const blank = (): Form => ({ id: null, title: '', body: '', audience: 'all', courseId: '', batch: '', pinned: false, publishAt: '', expiresAt: '', email: false });

/** Announcements for students: everyone, one course, or one batch. */
export function Notices() {
  const [notices, setNotices] = useState<Notice[]>([]);
  const [courses, setCourses] = useState<CourseRow[]>([]);
  const [canPostToAll, setCanPostToAll] = useState(false);
  const [emailReady, setEmailReady] = useState(false);
  const [form, setForm] = useState<Form | null>(null);
  const [batches, setBatches] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    try {
      const [n, c] = await Promise.all([
        staffApi<{ notices: Notice[]; canPostToAll: boolean; emailReady: boolean }>('/api/lms/admin/notices'),
        staffApi<{ courses: CourseRow[] }>('/api/lms/admin/courses'),
      ]);
      setNotices(n.notices);
      setCanPostToAll(n.canPostToAll);
      setEmailReady(n.emailReady);
      setCourses(c.courses);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load notices.');
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    setBatches([]);
    if (!form?.courseId) return;
    staffApi<{ batches: { batch: string }[] }>(`/api/lms/admin/courses/${form.courseId}`)
      .then((r) => setBatches(r.batches.map((b) => b.batch)))
      .catch(() => setBatches([]));
  }, [form?.courseId]);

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

  const openNew = () => setForm({ ...blank(), audience: canPostToAll ? 'all' : 'batch' });
  const openEdit = (n: Notice) =>
    setForm({ id: n.id, title: n.title, body: n.body, audience: n.audience, courseId: n.courseId ? String(n.courseId) : '', batch: n.batch ?? '', pinned: n.pinned, publishAt: toLocal(n.publishAt), expiresAt: toLocal(n.expiresAt), email: false });

  const save = (e: FormEvent) => {
    e.preventDefault();
    if (!form) return;
    const body = {
      title: form.title, body: form.body, audience: form.audience, courseId: form.courseId ? Number(form.courseId) : null, batch: form.batch,
      pinned: form.pinned, publishAt: fromLocal(form.publishAt), expiresAt: fromLocal(form.expiresAt), email: form.email,
    };
    run(async () => {
      if (form.id) {
        await staffApi(`/api/lms/admin/notices/${form.id}`, { method: 'PATCH', body });
        setForm(null);
        return 'Notice updated.';
      }
      const r = await staffApi<{ email?: { queued: number }; emailError?: string }>('/api/lms/admin/notices', { method: 'POST', body });
      setForm(null);
      return `Notice published.${r.email ? ` Emailing ${r.email.queued} student(s) in the background.` : ''}${r.emailError ? ` ${r.emailError}` : ''}`;
    });
  };

  const email = (n: Notice) =>
    run(async () => {
      if (!window.confirm(`Email “${n.title}” to every student in its audience who has an email address?${n.emailedAt ? '\n\nIt was emailed before.' : ''}`)) return;
      const r = await staffApi<{ queued: number }>(`/api/lms/admin/notices/${n.id}/email`, { method: 'POST' });
      return `Emailing ${r.queued} student(s) in the background.`;
    });

  const remove = (n: Notice) =>
    run(async () => {
      if (!window.confirm(`Delete the notice “${n.title}”? Students will no longer see it.`)) return;
      await staffApi(`/api/lms/admin/notices/${n.id}`, { method: 'DELETE' });
      return 'Notice deleted.';
    });

  const now = Date.now();
  const stateOf = (n: Notice) => (new Date(n.publishAt).getTime() > now ? 'Scheduled' : n.expiresAt && new Date(n.expiresAt).getTime() <= now ? 'Ended' : 'Showing');

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-ink/60">Students see notices on their learning-portal dashboard{emailReady ? ' — and you can also email them' : ''}.</p>
        <button type="button" className="brand-button-green px-5 py-2.5" onClick={openNew}><Plus className="h-4 w-4" aria-hidden="true" /> New notice</button>
      </div>
      {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      {notice && <p role="status" className="rounded-xl border border-shonar/30 bg-mint p-3 text-sm">{notice}</p>}

      {notices.length === 0 ? (
        <div className="rounded-2xl bg-cream p-10 text-center text-ink/60"><Megaphone className="mx-auto mb-2 h-8 w-8 text-ink/30" aria-hidden="true" /> No notices yet.</div>
      ) : (
        <ul className="space-y-3">
          {notices.map((n) => {
            const st = stateOf(n);
            return (
              <li key={n.id} className="rounded-2xl border border-ink/10 bg-white p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2 font-bold">
                      {n.pinned && <Pin className="h-4 w-4 text-sunrise-deep" aria-label="Pinned" />}
                      {n.title}
                      <span className={`pill text-xs ${st === 'Showing' ? 'bg-mint text-shonar' : st === 'Scheduled' ? 'bg-sky-100 text-sky-800' : 'bg-ink/10 text-ink/60'}`}>{st}</span>
                    </p>
                    <p className="mt-1 text-xs text-ink/60">
                      {n.audience === 'all' ? 'Everyone' : n.audience === 'course' ? `${n.courseTitle} · all batches` : `${n.courseTitle} · batch ${n.batch}`}
                      {' · '}from {when(n.publishAt)}{n.expiresAt ? ` to ${when(n.expiresAt)}` : ''}{n.createdBy ? ` · by ${n.createdBy}` : ''}
                    </p>
                    <p className="mt-2 line-clamp-3 whitespace-pre-line text-sm text-ink/80">{n.body}</p>
                    <p className="mt-2 flex flex-wrap gap-3 text-xs text-ink/55">
                      <span className="flex items-center gap-1"><Eye className="h-3.5 w-3.5" aria-hidden="true" /> {n.reads} read</span>
                      {n.emailedAt && <span className="flex items-center gap-1"><Mail className="h-3.5 w-3.5" aria-hidden="true" /> emailed {when(n.emailedAt)}{n.emailedCount ? ` · ${n.emailedCount} sent` : ''}</span>}
                    </p>
                  </div>
                  <div className="flex gap-1">
                    {emailReady && <button type="button" className="rounded-lg p-2 text-ink/60 hover:bg-mint hover:text-shonar" onClick={() => email(n)} disabled={busy} aria-label="Email this notice"><Mail className="h-4 w-4" /></button>}
                    <button type="button" className="rounded-lg p-2 text-ink/60 hover:bg-mint hover:text-shonar" onClick={() => openEdit(n)} disabled={busy} aria-label="Edit notice"><Pencil className="h-4 w-4" /></button>
                    <button type="button" className="rounded-lg p-2 text-ink/60 hover:bg-red-50 hover:text-red-700" onClick={() => remove(n)} disabled={busy} aria-label="Delete notice"><Trash2 className="h-4 w-4" /></button>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {form && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-ink/50 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-labelledby="notice-form-title">
          <form onSubmit={save} className="max-h-[92vh] w-full max-w-xl overflow-y-auto rounded-t-[1.75rem] bg-white p-6 shadow-2xl sm:rounded-[1.75rem]">
            <div className="flex items-start justify-between gap-3">
              <h2 id="notice-form-title" className="text-lg font-bold">{form.id ? 'Edit notice' : 'New notice'}</h2>
              <button type="button" className="rounded-full p-2 hover:bg-mint" onClick={() => setForm(null)} aria-label="Close"><X className="h-5 w-5" /></button>
            </div>
            <label className="mt-4 block text-sm font-semibold">Title<input className="form-field mt-1" value={form.title} maxLength={150} onChange={(e) => setForm({ ...form, title: e.target.value })} required /></label>
            <label className="mt-3 block text-sm font-semibold">Notice<textarea className="form-field mt-1 min-h-36" value={form.body} maxLength={5000} onChange={(e) => setForm({ ...form, body: e.target.value })} required placeholder="Write in Bangla or English. Leave an empty line between paragraphs." /></label>
            <fieldset className="mt-3">
              <legend className="text-sm font-semibold">Who sees it</legend>
              <div className="mt-1 grid grid-cols-3 gap-2">
                {(['all', 'course', 'batch'] as const).map((a) => (
                  <label key={a} className={`cursor-pointer rounded-xl border px-3 py-2 text-center text-sm font-semibold ${form.audience === a ? 'border-shonar bg-mint text-shonar' : 'border-ink/15'} ${a === 'all' && !canPostToAll ? 'cursor-not-allowed opacity-40' : ''}`}>
                    <input type="radio" name="aud" className="sr-only" disabled={a === 'all' && !canPostToAll} checked={form.audience === a} onChange={() => setForm({ ...form, audience: a })} />
                    {a === 'all' ? 'Everyone' : a === 'course' ? 'One course' : 'One batch'}
                  </label>
                ))}
              </div>
              {!canPostToAll && <p className="mt-1 text-xs text-ink/55">You can post to your assigned courses and batches.</p>}
            </fieldset>
            {form.audience !== 'all' && (
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                <label className="text-sm font-semibold">Course
                  <select className="form-field mt-1 py-2" value={form.courseId} onChange={(e) => setForm({ ...form, courseId: e.target.value, batch: '' })} required>
                    <option value="">Choose…</option>
                    {courses.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
                  </select>
                </label>
                {form.audience === 'batch' && (
                  <label className="text-sm font-semibold">Batch
                    <select className="form-field mt-1 py-2" value={form.batch} onChange={(e) => setForm({ ...form, batch: e.target.value })} required disabled={!form.courseId}>
                      <option value="">Choose…</option>
                      {batches.map((b) => <option key={b} value={b}>{b}</option>)}
                    </select>
                  </label>
                )}
              </div>
            )}
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <label className="text-sm font-semibold">Show from <span className="font-normal text-ink/55">(empty = now)</span><input type="datetime-local" className="form-field mt-1 py-2" value={form.publishAt} onChange={(e) => setForm({ ...form, publishAt: e.target.value })} /></label>
              <label className="text-sm font-semibold">Show until <span className="font-normal text-ink/55">(optional)</span><input type="datetime-local" className="form-field mt-1 py-2" value={form.expiresAt} onChange={(e) => setForm({ ...form, expiresAt: e.target.value })} /></label>
            </div>
            <label className="mt-3 flex items-center gap-2 text-sm font-semibold"><input type="checkbox" className="h-4 w-4 accent-shonar" checked={form.pinned} onChange={(e) => setForm({ ...form, pinned: e.target.checked })} /> Pin to the top</label>
            {!form.id && (
              <label className={`mt-2 flex items-center gap-2 text-sm font-semibold ${emailReady ? '' : 'opacity-50'}`}>
                <input type="checkbox" className="h-4 w-4 accent-shonar" disabled={!emailReady} checked={form.email} onChange={(e) => setForm({ ...form, email: e.target.checked })} />
                Also email it to the students {!emailReady && <span className="font-normal text-ink/55">(set up email first)</span>}
              </label>
            )}
            <div className="mt-5 flex gap-2">
              <button type="button" className="brand-button-secondary flex-1" onClick={() => setForm(null)}>Cancel</button>
              <button type="submit" className="brand-button-green flex-1" disabled={busy}>{busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />} {form.id ? 'Save' : 'Publish'}</button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
