import { useRef, useState, type FormEvent } from 'react';
import { BookOpen, Camera, KeyRound, Loader2, Trash2, UserRound } from 'lucide-react';
import { staffApi, staffFetch, type StaffUser } from '../api';
import { StaffAvatar } from './StaffUsers';

export function Account({ user, onChanged }: { user: StaffUser; onChanged: () => void }) {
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
      <div className="space-y-6">
        <ProfileCard user={user} onChanged={onChanged} />
        {user.role === 'trainer' && (
          <section className="rounded-[1.75rem] border border-ink/10 bg-white p-6">
            <h2 className="flex items-center gap-2 text-lg font-bold"><BookOpen className="h-5 w-5 text-shonar" aria-hidden="true" /> My courses</h2>
            {user.access?.length ? (
              <ul className="mt-3 space-y-2">
                {user.access.map((a) => (
                  <li key={a.id} className="rounded-xl bg-cream px-3 py-2 text-sm"><b>{a.courseTitle}</b> · {a.batch ? `batch ${a.batch}` : 'all batches'}</li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-sm text-ink/60">No courses assigned — you can see every course. An admin can limit this to your own courses.</p>
            )}
          </section>
        )}
      </div>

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

/** Own picture, name, phone and email. */
function ProfileCard({ user, onChanged }: { user: StaffUser; onChanged: () => void }) {
  const [name, setName] = useState(user.name);
  const [phone, setPhone] = useState(user.phone ?? '');
  const [email, setEmail] = useState(user.email ?? '');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const file = useRef<HTMLInputElement>(null);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setMsg(null);
    try {
      await staffApi('/api/staff/me', { method: 'PATCH', body: { name, phone, email } });
      setMsg({ ok: true, text: 'Profile saved.' });
      onChanged();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Could not save.' });
    } finally {
      setBusy(false);
    }
  };

  const upload = async (f: File | undefined) => {
    if (!f) return;
    setMsg(null);
    if (!/^image\/(jpeg|png|webp)$/.test(f.type)) return setMsg({ ok: false, text: 'Use a JPG, PNG or WebP image.' });
    if (f.size > 2 * 1024 * 1024) return setMsg({ ok: false, text: 'The picture must be smaller than 2 MB.' });
    setBusy(true);
    try {
      const res = await staffFetch('/api/staff/me/photo', { method: 'POST', headers: { 'Content-Type': f.type, 'X-Staff': '1' }, body: f });
      if (!res.ok) throw new Error(((await res.json().catch(() => ({}))) as { error?: string }).error || 'Upload failed.');
      onChanged();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Upload failed.' });
    } finally {
      setBusy(false);
      if (file.current) file.current.value = '';
    }
  };

  const removePhoto = async () => {
    setBusy(true);
    try {
      await staffApi('/api/staff/me/photo', { method: 'DELETE' });
      onChanged();
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="rounded-[1.75rem] border border-ink/10 bg-white p-6">
      <div className="flex flex-col items-center text-center">
        <div className="relative">
          <StaffAvatar name={user.name} photoUrl={user.photoUrl} size="h-20 w-20" />
          <button type="button" onClick={() => file.current?.click()} disabled={busy} aria-label="Change picture"
            className="absolute -bottom-1 -right-1 flex h-8 w-8 items-center justify-center rounded-full bg-sunrise text-ink shadow ring-2 ring-white">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Camera className="h-4 w-4" aria-hidden="true" />}
          </button>
          <input ref={file} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(e) => upload(e.target.files?.[0])} />
        </div>
        <p className="mt-3 text-sm text-ink/60">@{user.username}</p>
        <span className="pill mt-2 bg-mint capitalize text-shonar">{user.role}</span>
        {user.photoUrl && (
          <button type="button" onClick={removePhoto} disabled={busy} className="mt-2 inline-flex items-center gap-1 text-xs text-ink/60 hover:text-red-700">
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" /> Remove picture
          </button>
        )}
      </div>
      <form onSubmit={save} className="mt-5 space-y-3">
        <h2 className="flex items-center gap-2 font-bold"><UserRound className="h-5 w-5 text-shonar" aria-hidden="true" /> Profile</h2>
        <label className="block text-sm font-semibold">Name<input className="form-field mt-1" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} required /></label>
        <label className="block text-sm font-semibold">Phone<input className="form-field mt-1" inputMode="tel" value={phone} maxLength={20} onChange={(e) => setPhone(e.target.value)} placeholder="01XXXXXXXXX" /></label>
        <label className="block text-sm font-semibold">Email<input className="form-field mt-1" type="email" value={email} maxLength={254} onChange={(e) => setEmail(e.target.value)} placeholder="name@example.com" /></label>
        {msg && <p role="status" className={`rounded-xl p-3 text-sm ${msg.ok ? 'bg-mint' : 'bg-red-50 text-red-800'}`}>{msg.text}</p>}
        <button type="submit" className="brand-button-green w-full" disabled={busy || !name.trim()}>Save profile</button>
      </form>
    </section>
  );
}
