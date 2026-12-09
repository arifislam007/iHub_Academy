import { useState, type FormEvent } from 'react';
import { KeyRound, Loader2 } from 'lucide-react';
import { staffApi, type StaffUser } from '../api';

export function Account({ user }: { user: StaffUser }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (next !== again) {
      setMsg({ ok: false, text: 'The two new passwords do not match.' });
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      await staffApi('/api/staff/me/password', { method: 'POST', body: { currentPassword: current, newPassword: next } });
      setMsg({ ok: true, text: 'Password changed. Other devices have been signed out.' });
      setCurrent('');
      setNext('');
      setAgain('');
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Could not change the password.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-6 lg:grid-cols-[360px_minmax(0,520px)] lg:items-start">
      <section className="rounded-[1.75rem] border border-ink/10 bg-white p-6 text-center">
        <span className="mx-auto flex h-20 w-20 items-center justify-center rounded-full bg-ink text-2xl font-bold text-white">
          {user.name.split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase()}
        </span>
        <h2 className="mt-3 text-xl font-bold">{user.name}</h2>
        <p className="text-sm text-ink/60">@{user.username}</p>
        <span className="pill mt-3 bg-mint capitalize text-shonar">{user.role}</span>
      </section>

      <form onSubmit={submit} className="space-y-4 rounded-[1.75rem] border border-ink/10 bg-white p-6">
        <h2 className="flex items-center gap-2 text-lg font-bold"><KeyRound className="h-5 w-5 text-shonar" aria-hidden="true" /> Change password</h2>
        {[
          ['cur', 'Current password', current, setCurrent, 'current-password'],
          ['new', 'New password (8+ characters)', next, setNext, 'new-password'],
          ['again', 'Repeat new password', again, setAgain, 'new-password'],
        ].map(([id, label, value, set, ac]) => (
          <div key={id as string}>
            <label className="mb-1.5 block text-sm font-semibold" htmlFor={`pw-${id}`}>{label as string}</label>
            <input
              id={`pw-${id}`}
              className="form-field"
              type="password"
              autoComplete={ac as string}
              value={value as string}
              onChange={(e) => (set as (v: string) => void)(e.target.value)}
              required
            />
          </div>
        ))}
        {msg && <p role="status" className={`rounded-xl p-3 text-sm ${msg.ok ? 'bg-mint' : 'bg-red-50 text-red-800'}`}>{msg.text}</p>}
        <button type="submit" className="brand-button-green w-full" disabled={busy || !current || next.length < 8 || !again}>
          {busy && <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />} Change password
        </button>
      </form>
    </div>
  );
}
