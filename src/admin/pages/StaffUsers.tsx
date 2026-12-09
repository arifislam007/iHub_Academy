import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Loader2, ShieldCheck, UserPlus } from 'lucide-react';
import { fmtDateTime, staffApi, type Role, type StaffUser } from '../api';

type Row = StaffUser & { active: boolean; lastLoginAt: string | null; createdAt: string };

export function StaffUsers({ me }: { me: StaffUser }) {
  const [users, setUsers] = useState<Row[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({ username: '', name: '', role: 'trainer' as Role, password: '' });

  const load = useCallback(async () => {
    try {
      const r = await staffApi<{ users: Row[] }>('/api/staff/users');
      setUsers(r.users);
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
      const msg = `Account “${form.username}” created. Share the username and password with ${form.name} privately; they can change the password under My account.`;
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
            <li key={u.id} className="flex flex-col gap-3 p-5 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex min-w-0 items-center gap-3">
                <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full font-bold ${u.active ? 'bg-ink text-white' : 'bg-ink/10 text-ink/40'}`}>
                  {u.name.split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase()}
                </span>
                <div className="min-w-0">
                  <p className="truncate font-semibold">
                    {u.name} {u.id === me.id && <span className="text-xs font-normal text-ink/50">(you)</span>}
                  </p>
                  <p className="text-xs text-ink/60">@{u.username} · last sign-in {fmtDateTime(u.lastLoginAt)}</p>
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
          Trainers can open days, run quizzes, see results, send PINs and approve completion. Only admins see payments, contacts and staff accounts.
        </p>
      </form>
    </div>
  );
}
