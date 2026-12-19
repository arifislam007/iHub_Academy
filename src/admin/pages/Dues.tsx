import { useCallback, useEffect, useState } from 'react';
import { Download, RefreshCw } from 'lucide-react';
import { fmtDateTime, staffApi } from '../api';

type OrderDue = { orderId: number; ref: string; name: string; phone: string; email: string | null; course: string; batch: string; amount: number; status: string; createdAt: string };
type FreeDue = { registrationId: number; ref: string; name: string; phone: string; email: string | null; batch: string; isCurrent: boolean; what: 'admission' | 'certificate'; amount: number; createdAt: string };
type DuesData = {
  cashDue: OrderDue[];
  failedOnline: OrderDue[];
  freeUnpaid: FreeDue[];
  totals: { cashDue: number; failedOnline: number; freeUnpaid: number };
  fees: { admission: number; certificate: number };
};

const tk = (n: number) => `৳${n.toLocaleString('en-US')}`;
const csvCell = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;

/** Money still to collect: pay-at-centre registrations, failed online payments, free-course fees. */
export function Dues() {
  const [data, setData] = useState<DuesData | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [issued, setIssued] = useState<{ name: string; phone: string; pin: string } | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await staffApi<DuesData>('/api/lms/admin/dues'));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load dues.');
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

  const confirmCash = (o: OrderDue) =>
    run(async () => {
      const answer = window.prompt(`Cash received from ${o.name} (${o.phone}) for “${o.course}”, batch ${o.batch}.${o.status !== 'cash_due' ? '\nThis was an online payment that did not go through — make sure they did not also pay online.' : ''}\n\nAmount received (৳):`, String(o.amount));
      if (answer === null) return;
      const amount = Number(answer.replace(/[^\d.]/g, ''));
      if (!amount) throw new Error('Enter the amount received.');
      const r = await staffApi<{ emailed: boolean; emailedTo: string | null; pin: string | null; name: string; phone: string }>(`/api/lms/admin/orders/${o.orderId}/confirm-cash`, { method: 'POST', body: { amount } });
      if (r.pin) setIssued({ name: r.name, phone: r.phone, pin: r.pin });
      return `${tk(amount)} recorded — ${o.name} is now in “${o.course}”.${r.emailed ? ` Login details emailed to ${r.emailedTo}.` : r.pin ? ' Their login PIN is shown below (shown once).' : ' They already had a login.'}`;
    });

  const recordFree = (f: FreeDue, what: 'admission' | 'certificate') =>
    run(async () => {
      const amount = what === 'admission' ? data!.fees.admission : data!.fees.certificate;
      if (!window.confirm(`Record ${tk(amount)} cash (${what} fee) for ${f.ref} ${f.name}?`)) return;
      await staffApi(`/api/free-course/admin/registrations/${f.registrationId}/cash`, { method: 'POST', body: { [what]: true } });
      return `Recorded ${tk(amount)} for ${f.ref}.`;
    });

  const downloadCsv = () => {
    if (!data) return;
    const lines = [['type', 'ref', 'name', 'phone', 'email', 'course', 'batch', 'what', 'amount', 'since'].map(csvCell).join(',')];
    for (const o of data.cashDue) lines.push(['pay at centre', o.ref, o.name, o.phone, o.email, o.course, o.batch, 'course fee', o.amount, fmtDateTime(o.createdAt)].map(csvCell).join(','));
    for (const o of data.failedOnline) lines.push(['online not completed', o.ref, o.name, o.phone, o.email, o.course, o.batch, o.status, o.amount, fmtDateTime(o.createdAt)].map(csvCell).join(','));
    for (const f of data.freeUnpaid) lines.push(['free course', f.ref, f.name, f.phone, f.email, 'Free computer course', f.batch, f.what, f.amount, fmtDateTime(f.createdAt)].map(csvCell).join(','));
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['\ufeff' + lines.join('\n')], { type: 'text/csv;charset=utf-8' }));
    a.download = `dues_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  if (!data) return error ? <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p> : <p className="text-ink/60">Loading…</p>;
  const total = data.totals.cashDue + data.totals.freeUnpaid;

  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-3">
        <Stat label="Registered · pay at centre" value={tk(data.totals.cashDue)} sub={`${data.cashDue.length} student(s)`} />
        <Stat label="Free course fees not paid" value={tk(data.totals.freeUnpaid)} sub={`${data.freeUnpaid.length} registration(s)`} />
        <Stat label="Online payment not completed" value={tk(data.totals.failedOnline)} sub={`${data.failedOnline.length} in the last 30 days — follow up`} muted />
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-ink/70">Expected to collect: <b>{tk(total)}</b> (pay-at-centre + free course fees)</p>
        <div className="flex gap-2">
          <button type="button" className="brand-button-secondary px-4 py-2 text-sm" onClick={() => load()} disabled={busy}><RefreshCw className={`h-4 w-4 ${busy ? 'animate-spin' : ''}`} aria-hidden="true" /> Refresh</button>
          <button type="button" className="brand-button-secondary px-4 py-2 text-sm" onClick={downloadCsv}><Download className="h-4 w-4" aria-hidden="true" /> CSV</button>
        </div>
      </div>
      {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      {notice && <p role="status" className="rounded-xl border border-shonar/30 bg-mint p-3 text-sm">{notice}</p>}
      {issued && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-sunrise bg-sunrise/10 p-3 text-sm">
          <span className="font-semibold">Login for {issued.name}</span>
          <span className="text-ink/70">{issued.phone}</span>
          <span className="rounded bg-ink px-2 py-0.5 font-mono text-base tracking-widest text-white">{issued.pin}</span>
          <a className="brand-button-green px-3 py-1.5 text-xs" target="_blank" rel="noreferrer" href={`https://wa.me/88${issued.phone}?text=${encodeURIComponent(`সম্ভাবনা ইনোভেশন হাব — লার্নিং পোর্টাল\nমোবাইল: ${issued.phone}\nPIN: ${issued.pin}\n${window.location.origin}/learn/`)}`}>WhatsApp</a>
          <button type="button" className="ml-auto text-xs underline" onClick={() => setIssued(null)}>Hide</button>
        </div>
      )}

      <Section title="Registered · pay at centre" empty="Nobody is waiting to pay at the centre.">
        {data.cashDue.map((o) => (
          <Row key={o.ref} who={o} line={`${o.course} · batch ${o.batch} · ${o.ref}`} amount={o.amount} since={o.createdAt}>
            <button type="button" className="rounded-full bg-shonar px-3 py-1 text-xs font-semibold text-white" onClick={() => confirmCash(o)} disabled={busy}>Confirm cash</button>
          </Row>
        ))}
      </Section>

      <Section title="Free course — fees not paid" empty="All free-course registrations are paid.">
        {data.freeUnpaid.map((f) => (
          <Row key={f.ref} who={f} line={`Batch ${f.batch}${f.isCurrent ? ' (current)' : ''} · ${f.ref} · ${f.what === 'admission' ? 'admission' : 'certificate'} fee`} amount={f.amount} since={f.createdAt}>
            {f.what === 'admission' && <button type="button" className="rounded-full bg-shonar px-3 py-1 text-xs font-semibold text-white" onClick={() => recordFree(f, 'admission')} disabled={busy}>Admission {tk(data.fees.admission)}</button>}
            {(f.what === 'certificate' || f.amount > data.fees.admission) && <button type="button" className="rounded-full bg-cream px-3 py-1 text-xs font-semibold ring-1 ring-ink/15" onClick={() => recordFree(f, 'certificate')} disabled={busy}>Certificate {tk(data.fees.certificate)}</button>}
          </Row>
        ))}
      </Section>

      <Section title="Online payment not completed (last 30 days)" empty="No unfinished online payments." note="They tried to pay online but it did not finish, and they have not paid or joined since. Call them, or confirm cash if they pay at the centre.">
        {data.failedOnline.map((o) => (
          <Row key={o.ref} who={o} line={`${o.course} · batch ${o.batch} · ${o.status === 'initiated' ? 'not finished' : o.status}`} amount={o.amount} since={o.createdAt}>
            <button type="button" className="rounded-full bg-cream px-3 py-1 text-xs font-semibold ring-1 ring-ink/15" onClick={() => confirmCash(o)} disabled={busy}>Confirm cash</button>
          </Row>
        ))}
      </Section>
    </div>
  );
}

function Stat({ label, value, sub, muted = false }: { label: string; value: string; sub: string; muted?: boolean }) {
  return (
    <div className={`rounded-2xl p-4 ${muted ? 'bg-cream' : 'bg-mint'}`}>
      <p className="text-xs font-semibold uppercase tracking-wide text-ink/55">{label}</p>
      <p className="mt-1 text-2xl font-bold">{value}</p>
      <p className="text-xs text-ink/60">{sub}</p>
    </div>
  );
}

function Section({ title, empty, note, children }: { title: string; empty: string; note?: string; children: React.ReactNode[] }) {
  return (
    <section className="rounded-2xl border border-ink/10">
      <div className="border-b border-ink/10 p-3">
        <h2 className="font-bold">{title} <span className="font-normal text-ink/50">({children.length})</span></h2>
        {note && <p className="text-xs text-ink/55">{note}</p>}
      </div>
      {children.length ? <ul className="divide-y divide-ink/5">{children}</ul> : <p className="p-4 text-sm text-ink/55">{empty}</p>}
    </section>
  );
}

function Row({ who, line, amount, since, children }: { who: { name: string; phone: string; email: string | null }; line: string; amount: number; since: string; children: React.ReactNode }) {
  return (
    <li className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center">
      <div className="min-w-0 flex-1">
        <p className="font-semibold">{who.name} <a href={`tel:${who.phone}`} className="text-xs font-normal text-shonar">{who.phone}</a></p>
        <p className="text-xs text-ink/60">{line} · since {fmtDateTime(since)}</p>
      </div>
      <p className="font-bold sm:w-24 sm:text-right">{tk(amount)}</p>
      <div className="flex gap-1.5">{children}</div>
    </li>
  );
}
