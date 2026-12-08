import { useCallback, useEffect, useMemo, useState } from 'react';
import { apiBase, verifyLink } from '../lib/freeCourse';

type Registration = {
  id: number;
  reg_no: string;
  name: string;
  phone: string;
  location: string;
  batch: string;
  wants_certificate: boolean;
  admission_paid: boolean;
  certificate_paid: boolean;
  amount_paid: number;
  pending_payments: number;
  certificate_no: string | null;
  certificate_revoked: boolean | null;
  created_at: string;
};

type ListResponse = {
  batch: string;
  seatsTotal: number;
  seatsTaken: number;
  registrations: Registration[];
};

type Filter = 'all' | 'paid' | 'unpaid' | 'certificate';

function certificateUrl(no: string) {
  return `/certificate/certificate.html?no=${encodeURIComponent(no)}`;
}

async function readError(res: Response) {
  const data = await res.json().catch(() => ({} as { error?: string }));
  if (res.status === 401) return 'Invalid admin key.';
  return data.error || `Request failed (${res.status})`;
}

export function FreeCourseAdmin({ adminKey }: { adminKey: string }) {
  const [data, setData] = useState<ListResponse | null>(null);
  const [allBatches, setAllBatches] = useState(false);
  const [filter, setFilter] = useState<Filter>('all');
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const call = useCallback(
    async (path: string, init: RequestInit = {}) => {
      const res = await fetch(`${apiBase}/api/free-course/admin${path}`, {
        ...init,
        headers: { 'x-admin-key': adminKey, 'Content-Type': 'application/json', ...(init.headers || {}) },
        signal: AbortSignal.timeout(60000),
      });
      if (!res.ok) throw new Error(await readError(res));
      return res;
    },
    [adminKey]
  );

  const load = useCallback(async () => {
    setBusy(true);
    setError('');
    try {
      const res = await call(`/registrations${allBatches ? '?batch=all' : ''}`);
      setData(await res.json());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load');
    } finally {
      setBusy(false);
    }
  }, [call, allBatches]);

  useEffect(() => {
    load();
  }, [load]);

  const run = async (action: () => Promise<string | void>) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const msg = await action();
      if (msg) setNotice(msg);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed');
      setBusy(false);
    }
  };

  const recordCash = (r: Registration, what: 'admission' | 'certificate') =>
    run(async () => {
      const amount = what === 'admission' ? 200 : 100;
      if (!window.confirm(`Record ৳${amount} cash (${what}) for ${r.reg_no} ${r.name}?`)) return;
      await call(`/registrations/${r.id}/cash`, { method: 'POST', body: JSON.stringify({ [what]: true }) });
      return `Recorded ৳${amount} cash for ${r.reg_no}.`;
    });

  const editName = (r: Registration) =>
    run(async () => {
      const name = window.prompt(`Name for ${r.reg_no} (printed on the certificate):`, r.name);
      if (!name || name.trim() === r.name) return;
      await call(`/registrations/${r.id}`, { method: 'PATCH', body: JSON.stringify({ name }) });
      return `Name updated for ${r.reg_no}.`;
    });

  const issueCertificate = (r: Registration) =>
    run(async () => {
      // Printed exactly as typed, in English letters (the certificate fonts are Latin-only)
      const isEnglish = /^[A-Za-z][A-Za-z .'-]+$/.test(r.name);
      const holderName = window.prompt(
        `Issue certificate for ${r.reg_no} (${r.name}).\n\nName to PRINT on the certificate, in English letters.\nCheck the spelling: it cannot be changed after issuing.`,
        isEnglish ? r.name : ''
      );
      if (!holderName?.trim()) return;
      const completedOn = window.prompt(
        `Course completion date for ${holderName.trim()} (YYYY-MM-DD).\nThe course start (batch ${r.batch}) is printed as the "from" date.`,
        new Date().toISOString().slice(0, 10)
      );
      if (!completedOn) return;
      const res = await call(`/registrations/${r.id}/certificate`, {
        method: 'POST',
        body: JSON.stringify({ holderName: holderName.trim(), completedOn }),
      });
      const out = await res.json();
      window.open(certificateUrl(out.certificateNo), '_blank', 'noopener');
      return `Certificate ${out.certificateNo} issued to ${holderName.trim()}. Send the student this link: ${verifyLink(out.certificateNo)}`;
    });

  const reverify = () =>
    run(async () => {
      const res = await call('/payments/reverify', { method: 'POST' });
      const c = await res.json();
      return `Checked ${c.checked} pending payment(s): ${c.paid || 0} paid, ${c.failed || 0} failed, ${c.cancelled || 0} cancelled, ${c.initiated || 0} still pending${c.errors ? `, ${c.errors} errors` : ''}.`;
    });

  const downloadCsv = () =>
    run(async () => {
      const res = await call('/registrations/export');
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download = 'free_course_registrations.csv';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    });

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (data?.registrations ?? []).filter((r) => {
      if (filter === 'paid' && !r.admission_paid) return false;
      if (filter === 'unpaid' && r.admission_paid) return false;
      if (filter === 'certificate' && !r.wants_certificate) return false;
      if (!q) return true;
      return [r.reg_no, r.name, r.phone, r.location, r.certificate_no ?? ''].some((v) => v.toLowerCase().includes(q));
    });
  }, [data, filter, search]);

  const totalCollected = (data?.registrations ?? []).reduce((sum, r) => sum + Number(r.amount_paid), 0);

  return (
    <div>
      {data && (
        <div className="mb-4 grid gap-3 sm:grid-cols-4">
          <Stat label={`Seats (batch ${data.batch})`} value={`${data.seatsTaken} / ${data.seatsTotal}`} />
          <Stat label="Registrations shown" value={String(data.registrations.length)} />
          <Stat label="Want certificate" value={String(data.registrations.filter((r) => r.wants_certificate).length)} />
          <Stat label="Collected" value={`৳${totalCollected.toLocaleString()}`} />
        </div>
      )}

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <input
          className="form-field max-w-xs py-2"
          placeholder="Search name, phone, reg no…"
          aria-label="Search registrations"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <select className="form-field w-auto py-2" value={filter} onChange={(e) => setFilter(e.target.value as Filter)} aria-label="Filter">
          <option value="all">All</option>
          <option value="paid">Admission paid</option>
          <option value="unpaid">Not paid</option>
          <option value="certificate">Wants certificate</option>
        </select>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={allBatches} onChange={(e) => setAllBatches(e.target.checked)} /> All batches
        </label>
        <div className="ml-auto flex flex-wrap gap-2">
          <button type="button" className="brand-button-secondary px-4 py-2 text-sm" onClick={load} disabled={busy}>Refresh</button>
          <button type="button" className="brand-button-secondary px-4 py-2 text-sm" onClick={reverify} disabled={busy}>Re-check pending payments</button>
          <button type="button" className="brand-button-secondary px-4 py-2 text-sm" onClick={downloadCsv} disabled={busy}>Download CSV</button>
        </div>
      </div>

      {error && <div role="alert" className="mb-3 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}
      {notice && <div role="status" className="mb-3 rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</div>}

      <div className="font-bangla max-h-[70vh] overflow-auto rounded-xl border border-ink/10">
        <table className="w-full min-w-[1000px] text-sm">
          <thead className="sticky top-0 bg-mint text-left text-ink">
            <tr>
              <th className="p-2">Reg no</th>
              <th className="p-2">Name</th>
              <th className="p-2">Phone</th>
              <th className="p-2">Location</th>
              <th className="p-2">Admission ৳200</th>
              <th className="p-2">Certificate ৳100</th>
              <th className="p-2">Paid</th>
              <th className="p-2">Registered</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="align-top odd:bg-white even:bg-cream">
                <td className="p-2 font-mono">{r.reg_no}</td>
                <td className="p-2">
                  {r.name}
                  {!r.certificate_no && (
                    <button type="button" className="ml-2 text-xs text-shonar underline" onClick={() => editName(r)} disabled={busy}>edit</button>
                  )}
                </td>
                <td className="p-2"><a className="text-shonar" href={`tel:${r.phone}`}>{r.phone}</a></td>
                <td className="p-2">{r.location}</td>
                <td className="p-2">
                  {r.admission_paid ? (
                    <span className="pill bg-emerald-100 text-emerald-800">Paid</span>
                  ) : (
                    <>
                      <span className="pill bg-amber-100 text-amber-900">Unpaid</span>
                      {r.pending_payments > 0 && <span className="ml-1 text-xs text-ink/60">(online pending)</span>}
                      <button type="button" className="ml-2 text-xs text-shonar underline" onClick={() => recordCash(r, 'admission')} disabled={busy}>cash</button>
                    </>
                  )}
                </td>
                <td className="p-2">
                  {r.certificate_no ? (
                    <>
                      <a className="font-mono text-shonar underline" href={certificateUrl(r.certificate_no)} target="_blank" rel="noreferrer" title="Open certificate">
                        {r.certificate_no}{r.certificate_revoked ? ' (revoked)' : ''}
                      </a>
                      <button
                        type="button"
                        className="ml-2 text-xs text-shonar underline"
                        title="Copy the verification link to send to the student"
                        onClick={() => {
                          const link = verifyLink(r.certificate_no!);
                          navigator.clipboard?.writeText(link);
                          setNotice(`Copied: ${link}`);
                        }}
                      >
                        copy link
                      </button>
                    </>
                  ) : r.certificate_paid ? (
                    <>
                      <span className="pill bg-emerald-100 text-emerald-800">Paid</span>
                      <button
                        type="button"
                        className="ml-2 text-xs text-shonar underline disabled:text-ink/40 disabled:no-underline"
                        onClick={() => issueCertificate(r)}
                        disabled={busy || !r.admission_paid}
                        title={r.admission_paid ? 'Issue after the student completes the course' : 'Admission fee must be paid first'}
                      >
                        issue certificate
                      </button>
                    </>
                  ) : (
                    <>
                      <span className="text-ink/60">{r.wants_certificate ? 'Wants · unpaid' : '—'}</span>
                      <button type="button" className="ml-2 text-xs text-shonar underline" onClick={() => recordCash(r, 'certificate')} disabled={busy}>cash</button>
                    </>
                  )}
                </td>
                <td className="p-2">৳{Number(r.amount_paid).toLocaleString()}</td>
                <td className="p-2 whitespace-nowrap">{new Date(r.created_at).toLocaleString()}</td>
              </tr>
            ))}
            {!rows.length && (
              <tr><td colSpan={8} className="p-6 text-center text-ink/60">{busy ? 'Loading…' : 'No registrations yet.'}</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl bg-mint p-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-ink/60">{label}</p>
      <p className="mt-1 text-2xl font-bold text-shonar">{value}</p>
    </div>
  );
}

export default FreeCourseAdmin;
