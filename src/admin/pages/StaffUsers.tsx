import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { BookOpen, Loader2, Plus, ShieldCheck, UserPlus, X } from 'lucide-react';
import { fmtDateTime, staffApi, type Role, type StaffAccess, type StaffUser } from '../api';
import type { CourseRow } from '../courses';

type Row = StaffUser & { active: boolean; lastLoginAt: string | null; createdAt: string; access: StaffAccess[] };

/** Picture, or initials when there is none. */
export function StaffAvatar({ name, photoUrl, size = 'h-11 w-11', dim = false }: { name: string; photoUrl?: string | null; size?: string; dim?: boolean }) {
  const [broken, setBroken] = useState(false);
  return photoUrl && !broken ? (
    <img src={photoUrl} alt="" onError={() => setBroken(true)} className={`${size} shrink-0 rounded-full object-cover ${dim ? 'opacity-40' : ''}`} />
  ) : (
    <span className={`flex ${size} shrink-0 items-center justify-center rounded-full font-bold ${dim ? 'bg-ink/10 text-ink/40' : 'bg-ink text-white'}`} aria-hidden="true">
      {name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase()}
    </span>
  );
}

export function StaffUsers({ me }: { me: StaffUser }) {
  const [users, setUsers] = useState<Row[]>([]);
  const [courses, setCourses] = useState<CourseRow[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ username: '', name: '', role: 'trainer' as Role, password: '' });

  const load = useCallback(async () => {
    try {
      const [r, c] = await Promise.all([
        staffApi<{ users: Row[] }>('/api/staff/users'),
        staffApi<{ courses: CourseRow[] }>('/api/lms/admin/courses'),
      ]);
      setUsers(r.users);
      setCourses(c.courses);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load');
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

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

  const create = (e: FormEvent) => {
    e.preventDefault();
    run(async () => {
      await staffApi('/api/staff/users', { method: 'POST', body: form });
      const msg = `Account “${form.username}” created. Share the username and password with ${form.name} privately; they can change the password under My account.${form.role === 'trainer' ? ' Assign their courses below, or leave it empty to let them see every course.' : ''}`;
      setForm({ username: '', name: '', role: 'trainer', password: '' });
      return msg;
    });
  };

  const patch = (u: Row, body: Record<string, unknown>, msg: string) =>
    run(async () => {
      await staffApi(`/api/staff/users/${u.id}`, { method: 'PATCH', body });
      return msg;
    });

  const resetPassword = (u: Row) => {
    const pw = window.prompt(`New password for ${u.name} (@${u.username}), 8+ characters:`);
    if (!pw) return;
    patch(u, { password: pw }, `Password changed for @${u.username}. They have been signed out everywhere.`);
  };

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_400px] xl:items-start">
      <section className="rounded-[1.75rem] border border-ink/10 bg-white">
        {error && <p role="alert" className="m-5 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
        {notice && <p role="status" className="m-5 rounded-xl border border-shonar/30 bg-mint p-3 text-sm">{notice}</p>}
        <ul className="divide-y divide-ink/5">
          {users.map((u) => (
            <li key={u.id} className="space-y-3 p-5">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex min-w-0 items-center gap-3">
                  <StaffAvatar name={u.name} photoUrl={u.photoUrl} dim={!u.active} />
                  <div className="min-w-0">
                    <p className="truncate font-semibold">
                      {u.name} {u.id === me.id && <span className="text-xs font-normal text-ink/50">(you)</span>}
                    </p>
                    <p className="text-xs text-ink/60">@{u.username} · last sign-in {fmtDateTime(u.lastLoginAt)}</p>
                    {(u.phone || u.email) && <p className="truncate text-xs text-ink/60">{[u.phone, u.email].filter(Boolean).join(' · ')}</p>}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    className="form-field w-auto py-1.5 text-sm"
                    value={u.role}
                    disabled={busy || u.id === me.id}
                    onChange={(e) => patch(u, { role: e.target.value }, `@${u.username} is now ${e.target.value}.`)}
                    aria-label={`Role of ${u.username}`}
                  >
                    <option value="admin">Admin</option>
                    <option value="trainer">Trainer</option>
                    <option value="accounts">Accounts</option>
                  </select>
                  <span className={`pill ${u.active ? 'bg-mint text-shonar' : 'bg-red-50 text-red-700'}`}>{u.active ? 'Active' : 'Disabled'}</span>
                  <button type="button" className="brand-button-secondary px-3 py-1.5 text-xs" onClick={() => resetPassword(u)} disabled={busy}>Set password</button>
                  {u.id !== me.id && (
                    <button type="button" className="brand-button-secondary px-3 py-1.5 text-xs" disabled={busy}
                      onClick={() => patch(u, { active: !u.active }, `@${u.username} ${u.active ? 'disabled' : 'enabled'}.`)}>
                      {u.active ? 'Disable' : 'Enable'}
                    </button>
                  )}
                </div>
              </div>
              {u.role === 'trainer' && <AccessEditor user={u} courses={courses} busy={busy} run={run} />}
            </li>
          ))}
        </ul>
      </section>

      <form onSubmit={create} className="space-y-4 rounded-[1.75rem] border border-ink/10 bg-white p-6 xl:sticky xl:top-8">
        <h2 className="flex items-center gap-2 text-lg font-bold"><UserPlus className="h-5 w-5 text-shonar" aria-hidden="true" /> Add a staff account</h2>
        <div>
          <label className="mb-1.5 block text-sm font-semibold" htmlFor="new-name">Name</label>
          <input id="new-name" className="form-field" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-semibold" htmlFor="new-username">Username</label>
          <input id="new-username" className="form-field" autoCapitalize="none" spellCheck={false} placeholder="e.g. rahim" value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} required />
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-semibold" htmlFor="new-role">Role</label>
          <select id="new-role" className="form-field" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value as Role })}>
            <option value="trainer">Trainer — learning portal only</option>
            <option value="accounts">Accounts — payments, dues and money reports</option>
            <option value="admin">Admin — everything</option>
          </select>
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-semibold" htmlFor="new-password">Temporary password (8+ characters)</label>
          <input id="new-password" className="form-field" type="text" autoComplete="off" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} required />
        </div>
        <button type="submit" className="brand-button-green w-full" disabled={busy || !form.name || !form.username || form.password.length < 8}>
          {busy && <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />} Create account
        </button>
        <p className="flex gap-2 text-xs text-ink/60">
          <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
          Trainers can open days, run quizzes, see results, send PINs and approve completion — for every course, or only the courses and batches you assign. Only admins see payments, contacts and staff accounts.
        </p>
      </form>
    </div>
  );
}

/** A trainer's courses: none = every course; otherwise only these (all batches, or one batch). */
function AccessEditor({ user, courses, busy, run }: { user: Row; courses: CourseRow[]; busy: boolean; run: (fn: () => Promise<string | void>) => void }) {
  const [open, setOpen] = useState(false);
  const [courseId, setCourseId] = useState('');
  const [batches, setBatches] = useState<string[]>([]);
  const [batch, setBatch] = useState('');

  useEffect(() => {
    setBatch('');
    setBatches([]);
    if (!courseId) return;
    staffApi<{ batches: { batch: string }[] }>(`/api/lms/admin/courses/${courseId}`)
      .then((r) => setBatches(r.batches.map((b) => b.batch)))
      .catch(() => setBatches([]));
  }, [courseId]);

  const add = (e: FormEvent) => {
    e.preventDefault();
    run(async () => {
      await staffApi(`/api/staff/users/${user.id}/access`, { method: 'POST', body: { courseId: Number(courseId), batch: batch || null } });
      const title = courses.find((c) => String(c.id) === courseId)?.title ?? 'the course';
      setCourseId('');
      setOpen(false);
      return `${user.name} can now work with ${title}${batch ? ` (batch ${batch})` : ' (all batches)'}${user.access.length ? '' : ' — and no longer sees other courses'}.`;
    });
  };

  const remove = (a: StaffAccess) =>
    run(async () => {
      const last = user.access.length === 1;
      if (!window.confirm(`Remove ${a.courseTitle}${a.batch ? ` (batch ${a.batch})` : ''} from ${user.name}?${last ? '\n\nThis is their last course, so they will see every course again.' : ''}`)) return;
      await staffApi(`/api/staff/access/${a.id}`, { method: 'DELETE' });
      return `Removed from ${user.name}.${last ? ' They now see every course.' : ''}`;
    });

  return (
    <div className="rounded-2xl bg-cream/70 p-3 sm:ml-14">
      <div className="flex flex-wrap items-center gap-2">
        <span className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-ink/55"><BookOpen className="h-3.5 w-3.5" aria-hidden="true" /> Courses</span>
        {user.access.length === 0 ? (
          <span className="pill bg-white text-ink/70 ring-1 ring-ink/10">All courses (none assigned)</span>
        ) : (
          user.access.map((a) => (
            <span key={a.id} className="pill bg-white text-ink ring-1 ring-shonar/30">
              {a.courseTitle} · {a.batch ? `batch ${a.batch}` : 'all batches'}
              <button type="button" className="ml-1 rounded-full p-0.5 text-ink/50 hover:bg-red-50 hover:text-red-700" onClick={() => remove(a)} disabled={busy} aria-label={`Remove ${a.courseTitle}${a.batch ? ` batch ${a.batch}` : ''}`}>
                <X className="h-3.5 w-3.5" />
              </button>
            </span>
          ))
        )}
        {!open && (
          <button type="button" className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold text-shonar hover:bg-white" onClick={() => setOpen(true)} disabled={busy}>
            <Plus className="h-3.5 w-3.5" aria-hidden="true" /> Assign course
          </button>
        )}
      </div>
      {open && (
        <form onSubmit={add} className="mt-3 flex flex-wrap items-end gap-2">
          <label className="text-xs font-semibold">
            Course
            <select className="form-field mt-1 w-56 py-1.5 text-sm" value={courseId} onChange={(e) => setCourseId(e.target.value)} required>
              <option value="">Choose…</option>
              {courses.map((c) => <option key={c.id} value={c.id}>{c.title}{c.status === 'draft' ? ' (draft)' : ''}</option>)}
            </select>
          </label>
          <label className="text-xs font-semibold">
            Batch
            <select className="form-field mt-1 w-44 py-1.5 text-sm" value={batch} onChange={(e) => setBatch(e.target.value)} disabled={!courseId}>
              <option value="">All batches</option>
              {batches.map((b) => <option key={b} value={b}>{b}</option>)}
            </select>
          </label>
          <button type="submit" className="brand-button-green px-4 py-2 text-sm" disabled={busy || !courseId}>Assign</button>
          <button type="button" className="px-2 py-2 text-sm text-ink/60 underline" onClick={() => setOpen(false)}>Cancel</button>
          {user.access.length === 0 && <p className="w-full text-xs text-ink/60">Once a course is assigned, {user.name} sees only their assigned courses.</p>}
        </form>
      )}
    </div>
  );
}
