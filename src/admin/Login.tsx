import { useEffect, useState, type FormEvent } from 'react';
import { BarChart3, CalendarDays, GraduationCap, KeyRound, Loader2, LockKeyhole, ShieldCheck, User, Users } from 'lucide-react';
import { staffApi, type StaffUser } from './api';

type Mode = 'login' | 'setup' | 'recover';

const FEATURES = [
  { icon: BarChart3, title: 'Dashboard', text: 'Registrations, payments and quiz results' },
  { icon: CalendarDays, title: 'Days & quizzes', text: 'Open classes and quiz windows per batch' },
  { icon: GraduationCap, title: 'Students', text: 'PINs, progress and completion approval' },
  { icon: ShieldCheck, title: 'Certificates', text: 'Issued on approval, verifiable online' },
];

export function StaffLogin({ onSuccess }: { onSuccess: (u: StaffUser) => void }) {
  const [mode, setMode] = useState<Mode>('login');
  const [username, setUsername] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [password2, setPassword2] = useState('');
  const [setupKey, setSetupKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    staffApi<{ needsSetup: boolean }>('/api/staff/setup')
      .then((r) => r.needsSetup && setMode('setup'))
      .catch(() => {});
  }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    if (mode !== 'login' && password !== password2) {
      setError('The two passwords do not match.');
      return;
    }
    setBusy(true);
    try {
      if (mode === 'login') {
        const r = await staffApi<{ user: StaffUser }>('/api/staff/login', { method: 'POST', body: { username, password } });
        onSuccess(r.user);
        return;
      }
      if (mode === 'setup') {
        const r = await staffApi<{ user: StaffUser }>('/api/staff/setup', { method: 'POST', body: { adminKey: setupKey, username, name, password } });
        onSuccess(r.user);
        return;
      }
      await staffApi('/api/staff/recover', { method: 'POST', body: { adminKey: setupKey, username, password } });
      setMode('login');
      setPassword('');
      setPassword2('');
      setSetupKey('');
      setNotice('Password reset. Sign in with the new password.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  };

  const titles: Record<Mode, [string, string]> = {
    login: ['Welcome back', 'Sign in with your staff username and password.'],
    setup: ['Create the first admin', 'No staff account exists yet. Use the setup key (ADMIN_KEY in the server .env) once to create the first admin account.'],
    recover: ['Reset an admin password', 'Use the setup key (ADMIN_KEY in the server .env) to set a new password for an admin account.'],
  };

  return (
    <div className="grid min-h-screen bg-cream lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]">
      <section className="relative hidden overflow-hidden bg-ink p-12 text-white lg:flex lg:flex-col lg:justify-between xl:p-16">
        <div className="pointer-events-none absolute -right-24 -top-24 h-80 w-80 rounded-full bg-shonar/40" aria-hidden="true" />
        <div className="pointer-events-none absolute -bottom-32 -left-16 h-96 w-96 rounded-full bg-sunrise/10" aria-hidden="true" />
        <div className="relative flex items-center gap-3">
          <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-sunrise text-ink">
            <Users className="h-7 w-7" aria-hidden="true" />
          </span>
          <span>
            <span className="block text-lg font-bold">Staff Portal</span>
            <span className="block text-sm text-white/60">Sombhabona iHub</span>
          </span>
        </div>
        <div className="relative max-w-xl">
          <h2 className="text-4xl font-bold leading-tight xl:text-5xl">Run every batch from one place.</h2>
          <p className="mt-4 text-lg text-white/75">Admissions, the learning portal and certificates — for admins and trainers.</p>
          <ul className="mt-10 grid gap-4 sm:grid-cols-2">
            {FEATURES.map((f) => (
              <li key={f.title} className="flex gap-3 rounded-2xl bg-white/5 p-4 ring-1 ring-white/10">
                <f.icon className="h-6 w-6 shrink-0 text-sunrise" aria-hidden="true" />
                <span>
                  <span className="block font-semibold">{f.title}</span>
                  <span className="block text-sm text-white/65">{f.text}</span>
                </span>
              </li>
            ))}
          </ul>
        </div>
        <p className="relative text-sm text-white/50">Authorised staff only. Every action is tied to your account.</p>
      </section>

      <section className="flex items-center justify-center px-4 py-10 sm:px-8">
        <div className="w-full max-w-md">
          <div className="mb-8">
            <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-ink text-sunrise lg:hidden">
              <Users className="h-8 w-8" aria-hidden="true" />
            </span>
            <h1 className="mt-4 text-3xl font-bold lg:mt-0">{titles[mode][0]}</h1>
            <p className="mt-2 text-ink/70">{titles[mode][1]}</p>
          </div>

          <form onSubmit={submit} className="surface-card space-y-4 p-6 sm:p-8" noValidate>
            {mode !== 'login' && (
              <Field id="setup-key" label="Setup key" icon={<LockKeyhole className="h-4 w-4" />}>
                <input id="setup-key" className="form-field" type="password" autoComplete="off" value={setupKey} onChange={(e) => setSetupKey(e.target.value)} required />
              </Field>
            )}
            <Field id="staff-username" label="Username" icon={<User className="h-4 w-4" />}>
              <input id="staff-username" className="form-field" autoComplete="username" autoCapitalize="none" spellCheck={false} value={username} onChange={(e) => setUsername(e.target.value)} placeholder="e.g. rahim" required />
            </Field>
            {mode === 'setup' && (
              <Field id="staff-name" label="Your name" icon={<User className="h-4 w-4" />}>
                <input id="staff-name" className="form-field" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} required />
              </Field>
            )}
            <Field id="staff-password" label={mode === 'login' ? 'Password' : 'New password (8+ characters)'} icon={<KeyRound className="h-4 w-4" />}>
              <input id="staff-password" className="form-field" type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} value={password} onChange={(e) => setPassword(e.target.value)} required />
            </Field>
            {mode !== 'login' && (
              <Field id="staff-password2" label="Repeat password" icon={<KeyRound className="h-4 w-4" />}>
                <input id="staff-password2" className="form-field" type="password" autoComplete="new-password" value={password2} onChange={(e) => setPassword2(e.target.value)} required />
              </Field>
            )}

            {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
            {notice && <p role="status" className="rounded-xl border border-shonar/30 bg-mint p-3 text-sm text-ink">{notice}</p>}

            <button type="submit" className="brand-button-green w-full py-3.5 text-lg" disabled={busy || !username || !password}>
              {busy && <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />}
              {mode === 'login' ? 'Sign in' : mode === 'setup' ? 'Create admin account' : 'Reset password'}
            </button>

            {mode === 'login' && (
              <button type="button" className="w-full text-center text-sm text-ink/60 underline hover:text-shonar" onClick={() => { setMode('recover'); setError(''); }}>
                Forgot an admin password?
              </button>
            )}
            {mode === 'recover' && (
              <button type="button" className="w-full text-center text-sm text-ink/60 underline hover:text-shonar" onClick={() => { setMode('login'); setError(''); }}>
                Back to sign in
              </button>
            )}
          </form>
          <p className="mt-6 text-center text-sm text-ink/60">Trainers: ask an admin for an account. Students sign in at <a className="underline" href="/learn/">/learn</a>.</p>
        </div>
      </section>
    </div>
  );
}

function Field({ id, label, icon, children }: { id: string; label: string; icon: JSX.Element; children: React.ReactNode }) {
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 flex items-center gap-2 text-sm font-semibold">
        <span className="text-shonar" aria-hidden="true">{icon}</span>
        {label}
      </label>
      {children}
    </div>
  );
}
