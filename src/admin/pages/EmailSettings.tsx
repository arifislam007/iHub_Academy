import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { AlertTriangle, CheckCircle2, Loader2, RefreshCw, Send, XCircle } from 'lucide-react';
import { staffApi } from '../api';

type Settings = {
  enabled: boolean;
  host: string;
  port: number;
  security: 'tls' | 'starttls' | 'none';
  username: string;
  hasPassword: boolean;
  fromEmail: string;
  fromName: string;
  replyTo: string;
  updatedBy: string | null;
  updatedAt: string | null;
};

type LogRow = { id: number; to: string; kind: string; subject: string; status: 'sent' | 'failed'; error: string | null; createdAt: string };

const KIND_LABEL: Record<string, string> = {
  test: 'Test',
  'cash-request': 'Cash payment request',
  notice: 'Notice',
  purchase: 'Purchase confirmation',
  enrolled: 'Enrolled by staff',
  signup: 'Sign-up PIN',
  'signup-exists': 'Sign-up (already had account)',
  'pin-reset': 'Forgot PIN',
  'pin-staff': 'New PIN from staff',
  'free-registered': 'Free course registration',
  'free-paid': 'Free course fee paid',
  receipt: 'Money receipt',
};

const SECURITY = [
  { value: 'starttls', label: 'STARTTLS (usually port 587)' },
  { value: 'tls', label: 'SSL/TLS (usually port 465)' },
  { value: 'none', label: 'None (only for a server on your own network)' },
] as const;

const when = (iso: string) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Dhaka' });

/** Outgoing email (the centre's mail server): purchase confirmations, login details and PINs. Admins only. */
export function EmailSettings() {
  const [form, setForm] = useState<Settings | null>(null);
  const [password, setPassword] = useState('');
  const [keyOk, setKeyOk] = useState(true);
  const [testTo, setTestTo] = useState('');
  const [log, setLog] = useState<LogRow[]>([]);
  const [busy, setBusy] = useState<'' | 'save' | 'test' | 'log'>('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const loadLog = useCallback(async () => {
    setBusy((b) => b || 'log');
    try {
      setLog((await staffApi<{ log: LogRow[] }>('/api/lms/admin/email/log')).log);
    } finally {
      setBusy((b) => (b === 'log' ? '' : b));
    }
  }, []);

  useEffect(() => {
    staffApi<{ settings: Settings; keyOk: boolean }>('/api/lms/admin/email/settings')
      .then((r) => {
        setForm(r.settings);
        setKeyOk(r.keyOk);
      })
      .catch((e) => setMsg({ ok: false, text: e instanceof Error ? e.message : 'Could not load the settings.' }));
    loadLog().catch(() => {});
  }, [loadLog]);

  const set = <K extends keyof Settings>(k: K, v: Settings[K]) => setForm((f) => (f ? { ...f, [k]: v } : f));

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!form) return;
    setBusy('save');
    setMsg(null);
    try {
      const r = await staffApi<{ settings: Settings }>('/api/lms/admin/email/settings', { method: 'PUT', body: { ...form, password } });
      setForm(r.settings);
      setPassword('');
      setMsg({ ok: true, text: r.settings.enabled ? 'Saved. Send a test email to check the connection.' : 'Saved. Emails are switched off.' });
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Could not save.' });
    } finally {
      setBusy('');
    }
  };

  const test = async () => {
    setBusy('test');
    setMsg(null);
    try {
      await staffApi('/api/lms/admin/email/test', { method: 'POST', body: { to: testTo } });
      setMsg({ ok: true, text: `Test email sent to ${testTo}. Check that inbox (and its spam folder).` });
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'The test email could not be sent.' });
    } finally {
      setBusy('');
      loadLog().catch(() => {});
    }
  };

  if (!form) {
    return msg ? <p role="alert" className="rounded-xl bg-red-50 p-4 text-red-800">{msg.text}</p> : <Loader2 className="h-8 w-8 animate-spin text-shonar" aria-label="Loading" />;
  }

  const failed = log.filter((l) => l.status === 'failed').length;

  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,560px)_minmax(0,1fr)] xl:items-start">
      <div className="space-y-6">
        {!keyOk && (
          <p className="flex gap-2 rounded-xl border border-sunrise bg-sunrise/15 p-3 text-sm">
            <AlertTriangle className="h-5 w-5 shrink-0 text-ink" aria-hidden="true" />
            The server’s ADMIN_KEY is missing or short, so the mail password cannot be stored safely. Set ADMIN_KEY (32+ characters) on the server first.
          </p>
        )}

        <form onSubmit={save} className="space-y-5 rounded-[1.75rem] border border-ink/10 bg-white p-6">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-lg font-bold">Mail server (SMTP)</h2>
              <p className="text-sm text-ink/60">Use the details from your email provider or hosting company.</p>
            </div>
            <label className="flex shrink-0 cursor-pointer items-center gap-2 text-sm font-semibold">
              <input type="checkbox" className="h-5 w-5 accent-shonar" checked={form.enabled} onChange={(e) => set('enabled', e.target.checked)} />
              Send emails
            </label>
          </div>

          <div className="grid gap-4 sm:grid-cols-[1fr_120px]">
            <label className="block text-sm font-semibold">
              Server (host)
              <input className="form-field mt-1" value={form.host} onChange={(e) => set('host', e.target.value.trim())} placeholder="mail.example.com" required autoComplete="off" spellCheck={false} />
            </label>
            <label className="block text-sm font-semibold">
              Port
              <input className="form-field mt-1" type="number" min={1} max={65535} value={form.port} onChange={(e) => set('port', Number(e.target.value))} required />
            </label>
          </div>

          <label className="block text-sm font-semibold">
            Security
            <select
              className="form-field mt-1"
              value={form.security}
              onChange={(e) => {
                const v = e.target.value as Settings['security'];
                set('security', v);
                if (v === 'tls' && form.port === 587) set('port', 465);
                if (v === 'starttls' && form.port === 465) set('port', 587);
              }}
            >
              {SECURITY.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </label>

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block text-sm font-semibold">
              Username
              <input className="form-field mt-1" value={form.username} onChange={(e) => set('username', e.target.value)} autoComplete="off" spellCheck={false} placeholder="often the full email address" />
            </label>
            <label className="block text-sm font-semibold">
              Password
              <input
                className="form-field mt-1"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="new-password"
                placeholder={form.hasPassword ? '•••••••• (saved — leave empty to keep)' : ''}
              />
            </label>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="block text-sm font-semibold">
              Sender address
              <input className="form-field mt-1" type="email" value={form.fromEmail} onChange={(e) => set('fromEmail', e.target.value.trim())} placeholder="no-reply@example.com" required />
            </label>
            <label className="block text-sm font-semibold">
              Sender name
              <input className="form-field mt-1" value={form.fromName} maxLength={80} onChange={(e) => set('fromName', e.target.value)} />
            </label>
          </div>

          <label className="block text-sm font-semibold">
            Reply-to <span className="font-normal text-ink/55">(optional — where student replies go)</span>
            <input className="form-field mt-1" type="email" value={form.replyTo} onChange={(e) => set('replyTo', e.target.value.trim())} placeholder="info@example.com" />
          </label>

          <div className="flex flex-wrap items-center gap-3">
            <button type="submit" className="brand-button-green px-6" disabled={busy !== ''}>
              {busy === 'save' && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />} Save settings
            </button>
            {form.updatedAt && <span className="text-xs text-ink/55">Last saved {when(form.updatedAt)}{form.updatedBy ? ` by ${form.updatedBy}` : ''}</span>}
          </div>
          <p className="text-xs text-ink/55">The password is stored encrypted and is never shown again.</p>
        </form>

        <section className="space-y-3 rounded-[1.75rem] border border-ink/10 bg-white p-6">
          <h2 className="text-lg font-bold">Send a test email</h2>
          <p className="text-sm text-ink/60">Save first, then send a test to your own address.</p>
          <div className="flex gap-2">
            <input className="form-field min-w-0 flex-1" type="email" value={testTo} onChange={(e) => setTestTo(e.target.value)} placeholder="you@example.com" />
            <button type="button" className="brand-button-primary shrink-0 px-5" onClick={test} disabled={busy !== '' || !testTo}>
              {busy === 'test' ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Send className="h-4 w-4" aria-hidden="true" />} Send test
            </button>
          </div>
        </section>

        {msg && (
          <p role={msg.ok ? 'status' : 'alert'} className={`flex gap-2 rounded-xl p-3 text-sm ${msg.ok ? 'bg-mint text-shonar' : 'bg-red-50 text-red-800'}`}>
            {msg.ok ? <CheckCircle2 className="h-5 w-5 shrink-0" aria-hidden="true" /> : <XCircle className="h-5 w-5 shrink-0" aria-hidden="true" />}
            {msg.text}
          </p>
        )}

        <section className="rounded-[1.75rem] border border-ink/10 bg-cream/60 p-6 text-sm text-ink/75">
          <h2 className="font-bold text-ink">What students receive</h2>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            <li>Purchase confirmation with order details — and the first PIN for a new student.</li>
            <li>Login details when staff enroll a student who has an email.</li>
            <li>A PIN when they sign up on the learning portal, and a new PIN from “Forgot PIN”.</li>
            <li>A confirmation when they register for the free course (and when its fee is paid).</li>
          </ul>
          <p className="mt-2">While emails are off, sign-up and “Forgot PIN” are unavailable; everything else works as before (PINs on screen).</p>
        </section>
      </div>

      <section className="rounded-[1.75rem] border border-ink/10 bg-white p-6">
        <div className="mb-4 flex items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold">Recent emails</h2>
            <p className="text-sm text-ink/60">Last 100{failed ? ` · ${failed} failed` : ''}</p>
          </div>
          <button type="button" className="brand-button-secondary px-4 py-2 text-sm" onClick={() => loadLog().catch(() => {})} disabled={busy === 'log'}>
            <RefreshCw className={`h-4 w-4 ${busy === 'log' ? 'animate-spin' : ''}`} aria-hidden="true" /> Refresh
          </button>
        </div>
        {log.length === 0 ? (
          <p className="rounded-xl bg-cream p-6 text-center text-sm text-ink/60">No emails sent yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-xs uppercase tracking-wide text-ink/50">
                <tr><th className="py-2 pr-3">When</th><th className="py-2 pr-3">To</th><th className="py-2 pr-3">Type</th><th className="py-2">Result</th></tr>
              </thead>
              <tbody className="divide-y divide-ink/5">
                {log.map((l) => (
                  <tr key={l.id} className="align-top">
                    <td className="whitespace-nowrap py-2 pr-3 text-ink/60">{when(l.createdAt)}</td>
                    <td className="py-2 pr-3 break-all">{l.to}</td>
                    <td className="py-2 pr-3">{KIND_LABEL[l.kind] ?? l.kind}</td>
                    <td className="py-2">
                      {l.status === 'sent' ? (
                        <span className="rounded-full bg-mint px-2 py-0.5 text-xs font-semibold text-shonar">Sent</span>
                      ) : (
                        <span title={l.error ?? ''} className="block">
                          <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-700">Failed</span>
                          {l.error && <span className="mt-1 block text-xs text-red-700/80">{l.error}</span>}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
