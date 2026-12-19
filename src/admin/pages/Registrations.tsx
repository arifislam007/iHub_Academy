import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BellRing, Download, RefreshCw } from 'lucide-react';
import { verifyLink } from '../../app/lib/freeCourse';
import { fmtDateTime, staffApi, staffFetch } from '../api';
import { ReceiptModal } from './ReceiptModal';

type Row = {
  key: string;
  kind: 'free' | 'order' | 'staff';
  id: number;
  ref: string;
  name: string;
  phone: string;
  location: string | null;
  courseId: number | null;
  courseTitle: string;
  batch: string;
  status: 'paid' | 'pending' | 'cash_due' | 'unpaid' | 'cancelled' | 'failed' | 'added' | 'withdrawn';
  amount: number;
  how: {
    channel: string;
    source: string;
    method?: string | null;
    listPrice?: number | null;
    discount?: number;
    coupon?: string | null;
    campaign?: string | null;
    recordedBy?: string | null;
  } | null;
  createdAt: string;
  enrolled: boolean;
  certificateNo: string | null;
  free?: { admissionPaid: boolean; certificatePaid: boolean; wantsCertificate: boolean; pendingPayments: number; certificateNo: string | null; certificateRevoked: boolean | null };
};

type ListResponse = {
  rows: Row[];
  truncated: boolean;
  courses: { id: number; title: string; builtin: boolean }[];
  batches: { code: string; courseId: number; startDate: string | null; isCurrent: boolean }[];
  seats: { total: number; taken: number } | null;
};

type Preset = 'all' | 'today' | '7' | '30' | 'month' | 'custom';
type StatusFilter = 'all' | 'paid' | 'cash_due' | 'open' | 'failed' | 'staff' | 'certificate' | 'withdrawn';

const POLL_MS = 30000;
const SOURCE: Record<string, string> = { web: 'Website', portal: 'Student portal', offers: 'Offers page', staff: 'Centre' };
const STATUS: Record<Row['status'], [string, string]> = {
  paid: ['Paid', 'bg-emerald-100 text-emerald-800'],
  pending: ['Payment pending', 'bg-amber-100 text-amber-900'],
  cash_due: ['Registered · pay at centre', 'bg-sunrise/40 text-ink'],
  unpaid: ['Not paid', 'bg-amber-100 text-amber-900'],
  cancelled: ['Cancelled', 'bg-ink/10 text-ink/60'],
  failed: ['Failed', 'bg-red-50 text-red-700'],
  added: ['Added by staff', 'bg-sky-100 text-sky-800'],
  withdrawn: ['Withdrawn', 'bg-ink/10 text-ink/60'],
};

/** Bangladesh calendar date, n days from today */
const bdDay = (offset = 0) => new Date(Date.now() + 6 * 3600e3 + offset * 86400e3).toISOString().slice(0, 10);

function range(preset: Preset, from: string, to: string) {
  if (preset === 'today') return { from: bdDay(), to: bdDay() };
  if (preset === '7') return { from: bdDay(-6), to: bdDay() };
  if (preset === '30') return { from: bdDay(-29), to: bdDay() };
  if (preset === 'month') return { from: `${bdDay().slice(0, 8)}01`, to: bdDay() };
  if (preset === 'custom') return { from, to };
  return { from: '', to: '' };
}

const certificateUrl = (no: string) => `/certificate/certificate.html?no=${encodeURIComponent(no)}`;

function csvCell(v: unknown) {
  let s = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function Registrations() {
  const [data, setData] = useState<ListResponse | null>(null);
  const [course, setCourse] = useState('all');
  const [batch, setBatch] = useState('all');
  const [preset, setPreset] = useState<Preset>('30');
  const [from, setFrom] = useState(bdDay(-29));
  const [to, setTo] = useState(bdDay());
  const [status, setStatus] = useState<StatusFilter>('all');
  const [search, setSearch] = useState('');
  const [auto, setAuto] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [fresh, setFresh] = useState<Set<string>>(new Set());
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [receipt, setReceipt] = useState<{ key?: string; registrationId?: number } | null>(null);
  const seen = useRef<Set<string> | null>(null);
  const filterKey = useRef('');

  const dates = range(preset, from, to);
  const query = new URLSearchParams({ course, batch, ...(dates.from ? { from: dates.from } : {}), ...(dates.to ? { to: dates.to } : {}) }).toString();

  const load = useCallback(async (quiet = false) => {
    if (!quiet) setBusy(true);
    setError('');
    try {
      const out = await staffApi<ListResponse>(`/api/lms/admin/registrations?${query}`);
      // "New" = arrived since the page was opened with these filters
      if (filterKey.current !== query) {
        filterKey.current = query;
        seen.current = new Set(out.rows.map((r) => r.key));
        setFresh(new Set());
      } else if (seen.current) {
        const added = out.rows.filter((r) => !seen.current!.has(r.key)).map((r) => r.key);
        if (added.length) {
          added.forEach((k) => seen.current!.add(k));
          setFresh((f) => new Set([...f, ...added]));
        }
      }
      setData(out);
      setUpdatedAt(new Date());
    } catch (err) {
      if (!quiet) setError(err instanceof Error ? err.message : 'Failed to load');
    } finally {
      if (!quiet) setBusy(false);
    }
  }, [query]);

  useEffect(() => {
    load();
  }, [load]);

  // Keep the list up to date while the page is open (and visible)
  useEffect(() => {
    if (!auto) return;
    const t = window.setInterval(() => {
      if (document.visibilityState === 'visible') load(true);
    }, POLL_MS);
    return () => window.clearInterval(t);
  }, [auto, load]);

  const call = (path: string, init: RequestInit = {}) => staffFetch(`/api/free-course/admin${path}`, init);

  const run = async (action: () => Promise<string | void>) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const msg = await action();
      if (msg) setNotice(msg);
      await load(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Action failed');
    } finally {
      setBusy(false);
    }
  };

  // ----- course orders: cash received at the centre -----
  const [issued, setIssued] = useState<{ name: string; phone: string; pin: string } | null>(null);

  const confirmCash = (r: Row) =>
    run(async () => {
      const wasOnline = r.how?.channel === 'online';
      const answer = window.prompt(
        `Cash received from ${r.name} (${r.phone}) for “${r.courseTitle}”, batch ${r.batch}.\n` +
          (wasOnline ? 'This was an online payment that did not go through — check the student has not also paid online.\n' : '') +
          '\nAmount received (৳):',
        String(r.amount)
      );
      if (answer === null) return;
      const amount = Number(answer.replace(/[^\d.]/g, ''));
      if (!amount) throw new Error('Enter the amount received.');
      const out = await staffApi<{ emailed: boolean; emailedTo: string | null; pin: string | null; name: string; phone: string }>(`/api/lms/admin/orders/${r.id}/confirm-cash`, { method: 'POST', body: { amount } });
      if (out.pin) setIssued({ name: out.name, phone: out.phone, pin: out.pin });
      const login = out.emailed
        ? ` Login details emailed to ${out.emailedTo}.`
        : out.pin
          ? ' Their new login PIN is shown below — give it to the student now, it is shown only once.'
          : ' They already had a login (same mobile + PIN).';
      return `৳${amount} cash recorded. ${r.name} is now in “${r.courseTitle}”.${login}`;
    });

  const cancelCash = (r: Row) =>
    run(async () => {
      if (!window.confirm(`Cancel the cash request ${r.ref} from ${r.name}? They are not enrolled.`)) return;
      await staffApi(`/api/lms/admin/orders/${r.id}/cancel-cash`, { method: 'POST' });
      return `Cash request ${r.ref} cancelled.`;
    });

  // ----- free-course actions (unchanged) -----
  const recordCash = (r: Row, what: 'admission' | 'certificate') =>
    run(async () => {
      const amount = what === 'admission' ? 200 : 100;
      if (!window.confirm(`Record ৳${amount} cash (${what}) for ${r.ref} ${r.name}?`)) return;
      await call(`/registrations/${r.id}/cash`, { method: 'POST', body: JSON.stringify({ [what]: true }) });
      return `Recorded ৳${amount} cash for ${r.ref}.`;
    });

  const editName = (r: Row) =>
    run(async () => {
      const name = window.prompt(`Name for ${r.ref} (printed on the certificate):`, r.name);
      if (!name || name.trim() === r.name) return;
      await call(`/registrations/${r.id}`, { method: 'PATCH', body: JSON.stringify({ name }) });
      return `Name updated for ${r.ref}.`;
    });

  const issueCertificate = (r: Row) =>
    run(async () => {
      const isEnglish = /^[A-Za-z][A-Za-z .'-]+$/.test(r.name);
      const holderName = window.prompt(
        `Issue certificate for ${r.ref} (${r.name}).\n\nName to PRINT on the certificate, in English letters.\nCheck the spelling: it cannot be changed after issuing.`,
        isEnglish ? r.name : ''
      );
      if (!holderName?.trim()) return;
      const completedOn = window.prompt(
        `Course completion date for ${holderName.trim()} (YYYY-MM-DD).\nThe course start (batch ${r.batch}) is printed as the "from" date.`,
        bdDay()
      );
      if (!completedOn) return;
      const res = await call(`/registrations/${r.id}/certificate`, { method: 'POST', body: JSON.stringify({ holderName: holderName.trim(), completedOn }) });
      const out = await res.json();
      window.open(certificateUrl(out.certificateNo), '_blank', 'noopener');
      return `Certificate ${out.certificateNo} issued to ${holderName.trim()}. Send the student this link: ${verifyLink(out.certificateNo)}`;
    });

  const reverify = () =>
    run(async () => {
      const res = await call('/payments/reverify', { method: 'POST' });
      const c = await res.json();
      return `Checked ${c.checked} pending free-course payment(s): ${c.paid || 0} paid, ${c.failed || 0} failed, ${c.cancelled || 0} cancelled, ${c.initiated || 0} still pending${c.errors ? `, ${c.errors} errors` : ''}.`;
    });

  // ----- filtering, totals, CSV -----
  const batchOptions = useMemo(() => {
    const all = data?.batches ?? [];
    const list = course === 'all' ? all : all.filter((b) => String(b.courseId) === course);
    return list.map((b) => ({ ...b, label: `${b.code}${course === 'all' ? ` · ${data?.courses.find((c) => c.id === b.courseId)?.title ?? ''}` : ''}${b.isCurrent ? ' (current)' : ''}` }));
  }, [data, course]);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (data?.rows ?? []).filter((r) => {
      if (status === 'paid' && r.status !== 'paid') return false;
      if (status === 'cash_due' && r.status !== 'cash_due') return false;
      if (status === 'open' && !['pending', 'unpaid', 'cash_due'].includes(r.status)) return false;
      if (status === 'failed' && !['failed', 'cancelled'].includes(r.status)) return false;
      if (status === 'staff' && r.kind !== 'staff' && r.how?.channel !== 'cash') return false;
      if (status === 'certificate' && !(r.free?.wantsCertificate || r.certificateNo)) return false;
      if (status === 'withdrawn' && r.status !== 'withdrawn') return false;
      if (!q) return true;
      return [r.ref, r.name, r.phone, r.location ?? '', r.courseTitle, r.batch, r.how?.coupon ?? '', r.how?.campaign ?? '', r.certificateNo ?? ''].some((v) => v.toLowerCase().includes(q));
    });
  }, [data, status, search]);

  const totals = useMemo(() => ({
    count: rows.length,
    paid: rows.filter((r) => r.status === 'paid').length,
    open: rows.filter((r) => ['pending', 'unpaid', 'cash_due'].includes(r.status)).length,
    collected: rows.reduce((s, r) => s + (r.kind === 'free' ? r.amount : r.status === 'paid' ? r.amount : 0), 0),
    fresh: rows.filter((r) => fresh.has(r.key)).length,
  }), [rows, fresh]);

  const downloadCsv = () => {
    const head = ['ref', 'type', 'name', 'phone', 'location', 'course', 'batch', 'status', 'amount', 'how', 'coupon', 'campaign', 'discount', 'enrolled', 'certificate_no', 'created_at'];
    const lines = [head.join(',')];
    for (const r of rows) {
      const how = r.kind === 'free' ? 'Free course form' : r.kind === 'staff' ? 'Added by staff' : `${r.how?.channel ?? ''} · ${SOURCE[r.how?.source ?? ''] ?? r.how?.source ?? ''}`;
      lines.push([r.ref, r.kind, r.name, r.phone, r.location, r.courseTitle, r.batch, r.status, r.amount, how, r.how?.coupon, r.how?.campaign, r.how?.discount, r.enrolled ? 'yes' : 'no', r.certificateNo, fmtDateTime(r.createdAt)].map(csvCell).join(','));
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿' + lines.join('\n')], { type: 'text/csv;charset=utf-8' }));
    a.download = `registrations_${dates.from || 'all'}_${dates.to || 'all'}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const selectedFree = data?.courses.find((c) => String(c.id) === course)?.builtin;

  return (
    <div>
      {/* Filters */}
      <div className="mb-4 grid gap-3 rounded-2xl bg-cream/70 p-4 md:grid-cols-2 xl:grid-cols-[1.2fr_1fr_1.4fr_1fr]">
        <label className="block text-sm font-semibold">Course
          <select className="form-field mt-1 py-2" value={course} onChange={(e) => { setCourse(e.target.value); setBatch('all'); }}>
            <option value="all">All courses</option>
            {data?.courses.map((c) => <option key={c.id} value={c.id}>{c.title}{c.builtin ? ' (free course)' : ''}</option>)}
          </select>
        </label>
        <label className="block text-sm font-semibold">Batch
          <select className="form-field mt-1 py-2" value={batch} onChange={(e) => setBatch(e.target.value)}>
            <option value="all">All batches</option>
            {batchOptions.map((b) => <option key={b.code} value={b.code}>{b.label}</option>)}
          </select>
        </label>
        <div className="text-sm font-semibold">
          Signed up
          <div className="mt-1 flex flex-wrap gap-1.5">
            {([['today', 'Today'], ['7', '7 days'], ['30', '30 days'], ['month', 'This month'], ['all', 'Any time'], ['custom', 'Dates…']] as [Preset, string][]).map(([id, label]) => (
              <button key={id} type="button" onClick={() => setPreset(id)} aria-pressed={preset === id}
                className={`rounded-full px-3 py-1.5 text-xs font-semibold ring-1 ${preset === id ? 'bg-shonar text-white ring-shonar' : 'bg-white ring-ink/15 hover:bg-mint'}`}>
                {label}
              </button>
            ))}
          </div>
          {preset === 'custom' && (
            <div className="mt-2 flex items-center gap-2">
              <input type="date" className="form-field py-1.5 text-sm" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} aria-label="From date" />
              <span className="text-ink/50">to</span>
              <input type="date" className="form-field py-1.5 text-sm" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} aria-label="To date" />
            </div>
          )}
        </div>
        <label className="block text-sm font-semibold">Status
          <select className="form-field mt-1 py-2" value={status} onChange={(e) => setStatus(e.target.value as StatusFilter)}>
            <option value="all">All</option>
            <option value="paid">Paid</option>
            <option value="cash_due">Registered · pay at centre</option>
            <option value="open">Not paid / pending</option>
            <option value="failed">Failed / cancelled</option>
            <option value="staff">Cash or added at the centre</option>
            <option value="certificate">Certificate wanted / issued</option>
            <option value="withdrawn">Withdrawn</option>
          </select>
        </label>
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-2">
        <input className="form-field max-w-xs py-2" placeholder="Search name, phone, ref, coupon…" aria-label="Search registrations" value={search} onChange={(e) => setSearch(e.target.value)} />
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} /> Auto-update</label>
        {updatedAt && <span className="text-xs text-ink/50">Updated {updatedAt.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</span>}
        <div className="ml-auto flex flex-wrap gap-2">
          <button type="button" className="brand-button-secondary px-4 py-2 text-sm" onClick={() => load()} disabled={busy}><RefreshCw className={`h-4 w-4 ${busy ? 'animate-spin' : ''}`} aria-hidden="true" /> Refresh</button>
          <button type="button" className="brand-button-secondary px-4 py-2 text-sm" onClick={reverify} disabled={busy}>Re-check free-course payments</button>
          <button type="button" className="brand-button-secondary px-4 py-2 text-sm" onClick={downloadCsv} disabled={!rows.length}><Download className="h-4 w-4" aria-hidden="true" /> CSV ({rows.length})</button>
        </div>
      </div>

      {totals.fresh > 0 && (
        <div role="status" className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-sunrise bg-sunrise/15 p-3 text-sm">
          <span className="flex items-center gap-2 font-semibold"><BellRing className="h-4 w-4" aria-hidden="true" /> {totals.fresh} new sign-up{totals.fresh === 1 ? '' : 's'} since you opened this page</span>
          <button type="button" className="text-sm underline" onClick={() => setFresh(new Set())}>Mark as seen</button>
        </div>
      )}

      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Stat label="Sign-ups shown" value={String(totals.count)} />
        <Stat label="Paid" value={String(totals.paid)} />
        <Stat label="Not paid / pending" value={String(totals.open)} />
        <Stat label="Collected" value={`৳${totals.collected.toLocaleString('en-US')}`} />
        {data?.seats ? <Stat label={`Seats (batch ${batch})`} value={`${data.seats.taken} / ${data.seats.total}`} /> : <Stat label="Courses" value={course === 'all' ? 'All' : selectedFree ? 'Free course' : '1 course'} />}
      </div>

      {error && <div role="alert" className="mb-3 rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700">{error}</div>}
      {notice && <div role="status" className="mb-3 break-words rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</div>}
      {issued && (
        <div className="mb-3 flex flex-wrap items-center gap-3 rounded-xl border border-sunrise bg-sunrise/10 p-3 text-sm">
          <span className="font-semibold">Login for {issued.name}</span>
          <span className="text-ink/70">{issued.phone}</span>
          <span className="rounded bg-ink px-2 py-0.5 font-mono text-base tracking-widest text-white">{issued.pin}</span>
          <a
            className="brand-button-green px-3 py-1.5 text-xs"
            target="_blank"
            rel="noreferrer"
            href={`https://wa.me/88${issued.phone}?text=${encodeURIComponent(`সম্ভাবনা ইনোভেশন হাব — লার্নিং পোর্টাল\nমোবাইল: ${issued.phone}\nPIN: ${issued.pin}\n${window.location.origin}/learn/`)}`}
          >
            WhatsApp
          </a>
          <button type="button" className="ml-auto text-xs underline" onClick={() => setIssued(null)}>Hide</button>
        </div>
      )}
      {data?.truncated && <p className="mb-3 text-sm text-amber-800">Showing the newest 3,000 — narrow the dates or pick a course to see older ones.</p>}

      <div className="font-bangla max-h-[70vh] overflow-auto rounded-xl border border-ink/10">
        <table className="w-full min-w-[1100px] text-sm">
          <thead className="sticky top-0 z-10 bg-mint text-left text-ink">
            <tr>
              <th className="p-2">Ref</th>
              <th className="p-2">Student</th>
              <th className="p-2">Course · batch</th>
              <th className="p-2">How</th>
              <th className="p-2">Payment</th>
              <th className="p-2 text-right">Amount</th>
              <th className="p-2">Signed up</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const isNew = fresh.has(r.key);
              return (
                <tr key={r.key} className={`align-top ${isNew ? 'bg-sunrise/15' : 'odd:bg-white even:bg-cream'}`}>
                  <td className="p-2">
                    <span className="font-mono text-xs">{r.ref}</span>
                    {isNew && <span className="ml-1 rounded-full bg-sunrise px-1.5 py-0.5 text-[10px] font-bold text-ink">NEW</span>}
                  </td>
                  <td className="p-2">
                    <span className="font-semibold">{r.name}</span>
                    {r.kind === 'free' && !r.free?.certificateNo && (
                      <button type="button" className="ml-2 text-xs text-shonar underline" onClick={() => editName(r)} disabled={busy}>edit</button>
                    )}
                    <a className="block text-xs text-shonar" href={`tel:${r.phone}`}>{r.phone}</a>
                    {r.location && <span className="block text-xs text-ink/55">{r.location}</span>}
                  </td>
                  <td className="p-2">
                    <span className="block">{r.courseTitle}</span>
                    <span className="text-xs text-ink/55">Batch {r.batch}{r.enrolled ? ' · in learning portal' : ''}</span>
                  </td>
                  <td className="p-2 text-xs">
                    {r.kind === 'free' ? 'Free course form' : r.kind === 'staff' ? 'Added by staff' : (
                      <>
                        {r.how?.channel === 'cash' ? `Cash${r.how.recordedBy ? ` · ${r.how.recordedBy}` : ''}` : r.how?.channel === 'free' ? 'Free' : `Online${r.how?.method ? ` · ${r.how.method}` : ''}`}
                        <span className="block text-ink/55">{SOURCE[r.how?.source ?? ''] ?? r.how?.source}</span>
                        {(r.how?.campaign || r.how?.coupon) && <span className="block text-shonar">{r.how.campaign ? `Campaign ${r.how.campaign}` : ''}{r.how.campaign && r.how.coupon ? ' · ' : ''}{r.how.coupon ? `Coupon ${r.how.coupon}` : ''}</span>}
                      </>
                    )}
                  </td>
                  <td className="p-2">
                    {r.kind === 'free' && r.free ? (
                      <>
                        <FreePayment r={r} busy={busy} onCash={recordCash} onIssue={issueCertificate} onCopied={setNotice} />
                        {(r.free.admissionPaid || r.free.certificatePaid) && (
                          <button type="button" className="mt-1 text-xs font-semibold text-shonar underline" onClick={() => setReceipt({ registrationId: r.id })}>Receipt</button>
                        )}
                      </>
                    ) : (
                      <>
                        <span className={`pill text-xs ${STATUS[r.status][1]}`}>{STATUS[r.status][0]}</span>
                        {r.certificateNo && <a className="mt-1 block font-mono text-xs text-shonar underline" href={certificateUrl(r.certificateNo)} target="_blank" rel="noreferrer">{r.certificateNo}</a>}
                        {r.kind === 'order' && r.status === 'paid' && r.amount > 0 && (
                          <button type="button" className="mt-1 block text-xs font-semibold text-shonar underline" onClick={() => setReceipt({ key: `o${r.id}` })}>Receipt</button>
                        )}
                        {r.kind === 'order' && ['cash_due', 'pending', 'failed', 'cancelled'].includes(r.status) && (
                          <span className="mt-1.5 flex flex-wrap gap-1.5">
                            <button type="button" className="rounded-full bg-shonar px-2.5 py-1 text-xs font-semibold text-white hover:bg-shonar/90" onClick={() => confirmCash(r)} disabled={busy}>
                              Confirm cash
                            </button>
                            {r.status === 'cash_due' && (
                              <button type="button" className="rounded-full px-2 py-1 text-xs text-ink/60 underline hover:text-red-700" onClick={() => cancelCash(r)} disabled={busy}>
                                Cancel
                              </button>
                            )}
                          </span>
                        )}
                      </>
                    )}
                  </td>
                  <td className="p-2 text-right">
                    {r.kind === 'staff' ? '—' : `৳${Number(r.amount).toLocaleString('en-US')}`}
                    {r.how?.discount ? <span className="block text-xs text-ink/50">−৳{r.how.discount} of ৳{r.how.listPrice}</span> : null}
                  </td>
                  <td className="p-2 whitespace-nowrap text-xs">{fmtDateTime(r.createdAt)}</td>
                </tr>
              );
            })}
            {!rows.length && (
              <tr><td colSpan={7} className="p-6 text-center text-ink/60">{busy ? 'Loading…' : 'No sign-ups for these filters.'}</td></tr>
            )}
          </tbody>
        </table>
      </div>
      {receipt && <ReceiptModal receiptKey={receipt.key} registrationId={receipt.registrationId} onClose={() => setReceipt(null)} />}
    </div>
  );
}

/** Free course: admission ৳200 and certificate ৳100, with the cash / issue buttons. */
function FreePayment({ r, busy, onCash, onIssue, onCopied }: { r: Row; busy: boolean; onCash: (r: Row, w: 'admission' | 'certificate') => void; onIssue: (r: Row) => void; onCopied: (s: string) => void }) {
  const f = r.free!;
  return (
    <div className="space-y-1 text-xs">
      <div>
        Admission:{' '}
        {f.admissionPaid ? <span className="pill bg-emerald-100 text-emerald-800">Paid</span> : (
          <>
            <span className="pill bg-amber-100 text-amber-900">{f.pendingPayments ? 'Online pending' : 'Unpaid'}</span>
            <button type="button" className="ml-1 text-shonar underline" onClick={() => onCash(r, 'admission')} disabled={busy}>cash</button>
          </>
        )}
      </div>
      <div>
        Certificate:{' '}
        {f.certificateNo ? (
          <>
            <a className="font-mono text-shonar underline" href={certificateUrl(f.certificateNo)} target="_blank" rel="noreferrer">{f.certificateNo}{f.certificateRevoked ? ' (revoked)' : ''}</a>
            <button type="button" className="ml-1 text-shonar underline" onClick={() => { const link = verifyLink(f.certificateNo!); navigator.clipboard?.writeText(link); onCopied(`Copied: ${link}`); }}>copy link</button>
          </>
        ) : f.certificatePaid ? (
          <>
            <span className="pill bg-emerald-100 text-emerald-800">Paid</span>
            <button type="button" className="ml-1 text-shonar underline disabled:text-ink/40 disabled:no-underline" onClick={() => onIssue(r)} disabled={busy || !f.admissionPaid}>issue</button>
          </>
        ) : (
          <>
            <span className="text-ink/60">{f.wantsCertificate ? 'Wants · unpaid' : '—'}</span>
            <button type="button" className="ml-1 text-shonar underline" onClick={() => onCash(r, 'certificate')} disabled={busy}>cash</button>
          </>
        )}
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

export default Registrations;
