import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ArrowLeft, KeyRound, Search, UserRound } from 'lucide-react';
import { fmtDateTime, staffApi } from '../api';
import { ReceiptModal } from './ReceiptModal';

type Row = { id: number; name: string; phone: string; email: string | null; hasPhoto: boolean; hasPin: boolean; createdAt: string; signedUp: boolean; lastSeenAt: string | null; courses: { title: string; batch: string; status: string }[] };
type Summary = { present: number; late: number; absent: number; excused: number; total: number; percent: number | null };
type Detail = {
  student: { id: number; name: string; phone: string; email: string | null; photoUrl: string | null; hasPin: boolean; locked: boolean; createdAt: string; signedUpAt: string | null };
  enrollments: { id: number; course: string; batch: string; status: string; createdAt: string; approvedAt: string | null; withdrawnAt: string | null; attendance: Summary | null }[];
  payments: { history: { ref: string; course: string; what: string; amount: number; channel: string; status: string; date: string; receiptKey: string | null }[]; dues: { ref: string; course: string; what: string; amount: number }[]; paidTotal: number; dueTotal: number };
  certificates: { certificateNo: string; issuedAt: string; revoked: boolean; course: string }[];
};

const tk = (n: number) => `৳${n.toLocaleString('en-US')}`;

/** Every student: search, open a profile, correct name / mobile / email, reset the PIN. */
export function Students() {
  const [q, setQ] = useState('');
  const [page, setPage] = useState(0);
  const [data, setData] = useState<{ total: number; students: Row[] } | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    try {
      setData(await staffApi(`/api/lms/admin/students?q=${encodeURIComponent(q)}&page=${page}`));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load students.');
    }
  }, [q, page]);

  useEffect(() => {
    const t = window.setTimeout(load, 300);
    return () => window.clearTimeout(t);
  }, [load]);

  const openStudent = async (id: number, keepNotice = false) => {
    setError('');
    if (!keepNotice) setNotice('');
    try {
      setDetail(await staffApi(`/api/lms/admin/students/${id}`));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not open the student.');
    }
  };

  if (detail) return <StudentDetail d={detail} onBack={() => { setDetail(null); load(); }} onReload={() => openStudent(detail.student.id, true)} notice={notice} setNotice={setNotice} />;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <label className="relative max-w-md flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink/40" aria-hidden="true" />
          <input className="form-field py-2 pl-9" placeholder="Search name, mobile or email" value={q} onChange={(e) => { setQ(e.target.value); setPage(0); }} aria-label="Search students" />
        </label>
        {data && <span className="text-sm text-ink/60">{data.total} student(s)</span>}
      </div>
      {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      <div className="overflow-x-auto rounded-2xl border border-ink/10">
        <table className="w-full min-w-[720px] text-sm">
          <thead className="bg-cream text-left text-xs text-ink/60"><tr><th className="p-2">Student</th><th className="p-2">Courses</th><th className="p-2">Login</th><th className="p-2">Joined</th><th className="p-2">Last seen</th></tr></thead>
          <tbody className="divide-y divide-ink/5">
            {data?.students.map((s) => (
              <tr key={s.id} className="cursor-pointer hover:bg-mint/40" onClick={() => openStudent(s.id)}>
                <td className="p-2"><span className="font-semibold">{s.name}</span><span className="block text-xs text-ink/55">{s.phone}{s.email ? ` · ${s.email}` : ''}</span></td>
                <td className="p-2 text-xs">{s.courses.length ? s.courses.slice(0, 3).map((c) => `${c.title} (${c.batch}${c.status === 'withdrawn' ? ', withdrawn' : ''})`).join(' · ') : <span className="text-ink/40">—</span>}</td>
                <td className="p-2 text-xs">{s.hasPin ? 'Has PIN' : 'No PIN yet'}{s.signedUp ? ' · signed up online' : ''}</td>
                <td className="whitespace-nowrap p-2 text-xs">{fmtDateTime(s.createdAt)}</td>
                <td className="whitespace-nowrap p-2 text-xs">{s.lastSeenAt ? fmtDateTime(s.lastSeenAt) : '—'}</td>
              </tr>
            ))}
            {data && !data.students.length && <tr><td colSpan={5} className="p-6 text-center text-ink/60">No students found.</td></tr>}
          </tbody>
        </table>
      </div>
      {data && data.total > 50 && (
        <div className="flex items-center gap-2 text-sm">
          <button type="button" className="brand-button-secondary px-3 py-1.5" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</button>
          <span>Page {page + 1} of {Math.ceil(data.total / 50)}</span>
          <button type="button" className="brand-button-secondary px-3 py-1.5" disabled={(page + 1) * 50 >= data.total} onClick={() => setPage(page + 1)}>Next</button>
        </div>
      )}
    </div>
  );
}

function StudentDetail({ d, onBack, onReload, notice, setNotice }: { d: Detail; onBack: () => void; onReload: () => void; notice: string; setNotice: (s: string) => void }) {
  const s = d.student;
  const [form, setForm] = useState({ name: s.name, phone: s.phone, email: s.email ?? '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [pin, setPin] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<string | null>(null);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (form.phone !== s.phone && !window.confirm(`Change the mobile number from ${s.phone} to ${form.phone}?\n\nThe student will log in with the new number. Their orders and free-course registrations move to it too.`)) return;
    setBusy(true);
    setError('');
    try {
      const r = await staffApi<{ moved: { orders: number; registrations: number; renamedOrders?: number; renamedRegistrations?: number; certificatesKept?: number } }>(`/api/lms/admin/students/${s.id}`, { method: 'PATCH', body: form });
      const m = r.moved;
      const parts = ['Saved.'];
      if (m.orders || m.registrations) parts.push(`Moved ${m.orders} order(s) and ${m.registrations} registration(s) to the new number.`);
      if (m.renamedOrders || m.renamedRegistrations) parts.push(`New name also set on ${m.renamedOrders ?? 0} order(s) and ${m.renamedRegistrations ?? 0} free-course registration(s) — lists and money receipts now show it.`);
      if (m.certificatesKept) parts.push(`${m.certificatesKept} issued certificate(s) keep the name printed on them.`);
      setNotice(parts.join(' '));
      onReload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save.');
    } finally {
      setBusy(false);
    }
  };

  const resetPin = async () => {
    if (!window.confirm(`Give ${s.name} a new PIN? The old PIN stops working and they are signed out.`)) return;
    setBusy(true);
    try {
      const r = await staffApi<{ pin: string; emailed: boolean; email: string | null }>(`/api/lms/admin/students/${s.id}/pin`, { method: 'POST' });
      setPin(r.pin);
      setNotice(r.emailed ? `New PIN also emailed to ${r.email}.` : 'New PIN below — give it to the student.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not reset the PIN.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <button type="button" className="inline-flex items-center gap-1 text-sm font-semibold text-shonar" onClick={onBack}><ArrowLeft className="h-4 w-4" aria-hidden="true" /> All students</button>
      {notice && <p role="status" className="rounded-xl border border-shonar/30 bg-mint p-3 text-sm">{notice}</p>}
      {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      <div className="grid gap-5 lg:grid-cols-[340px_minmax(0,1fr)]">
        <form onSubmit={save} className="space-y-3 rounded-2xl border border-ink/10 bg-white p-5">
          <div className="flex items-center gap-3">
            {s.photoUrl ? <img src={s.photoUrl} alt="" className="h-14 w-14 rounded-full object-cover" /> : <span className="flex h-14 w-14 items-center justify-center rounded-full bg-ink text-white"><UserRound className="h-6 w-6" aria-hidden="true" /></span>}
            <div className="text-xs text-ink/60">Joined {fmtDateTime(s.createdAt)}{s.signedUpAt ? ' · signed up online' : ''}<br />{s.hasPin ? 'Has a PIN' : 'No PIN yet'}{s.locked ? ' · locked (too many wrong PINs)' : ''}</div>
          </div>
          <label className="block text-sm font-semibold">Name <span className="font-normal text-ink/55">(also updates their orders, registrations and receipts)</span><input className="form-field mt-1 py-2" value={form.name} maxLength={100} onChange={(e) => setForm({ ...form, name: e.target.value })} required /></label>
          <label className="block text-sm font-semibold">Mobile (login)<input className="form-field mt-1 py-2" inputMode="tel" value={form.phone} maxLength={14} onChange={(e) => setForm({ ...form, phone: e.target.value })} required /></label>
          <label className="block text-sm font-semibold">Email<input className="form-field mt-1 py-2" type="email" value={form.email} maxLength={254} onChange={(e) => setForm({ ...form, email: e.target.value })} /></label>
          <button type="submit" className="brand-button-green w-full py-2" disabled={busy}>Save changes</button>
          <button type="button" className="brand-button-secondary w-full py-2" disabled={busy} onClick={resetPin}><KeyRound className="h-4 w-4" aria-hidden="true" /> Reset PIN</button>
          {pin && <p className="rounded-xl bg-sunrise/20 p-3 text-center font-mono text-xl tracking-widest">{pin}</p>}
        </form>
        <div className="space-y-5">
          <section className="rounded-2xl border border-ink/10 bg-white p-5">
            <h3 className="font-bold">Courses</h3>
            <ul className="mt-2 divide-y divide-ink/5 text-sm">
              {d.enrollments.map((e) => (
                <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <span><b>{e.course}</b> · batch {e.batch} <span className="text-xs text-ink/55">· since {fmtDateTime(e.createdAt)}</span></span>
                  <span className="flex gap-2 text-xs">
                    {e.attendance?.percent !== null && e.attendance?.percent !== undefined && <span className={`rounded-full px-2 py-0.5 ${e.attendance.percent >= 75 ? 'bg-mint text-shonar' : 'bg-red-50 text-red-700'}`}>Attendance {e.attendance.percent}%</span>}
                    <span className="rounded-full bg-cream px-2 py-0.5 capitalize">{e.status}{e.approvedAt ? ' · completed' : ''}</span>
                  </span>
                </li>
              ))}
              {!d.enrollments.length && <li className="py-2 text-ink/55">Not in any course.</li>}
            </ul>
          </section>
          <section className="rounded-2xl border border-ink/10 bg-white p-5">
            <h3 className="font-bold">Payments <span className="text-sm font-normal text-ink/60">· paid {tk(d.payments.paidTotal)}{d.payments.dueTotal ? ` · due ${tk(d.payments.dueTotal)}` : ''}</span></h3>
            {d.payments.dues.length > 0 && <ul className="mt-2 space-y-1 text-sm">{d.payments.dues.map((x) => <li key={x.ref + x.what} className="rounded-lg bg-sunrise/15 px-3 py-1.5">Due: {x.course} — {x.what} · <b>{tk(x.amount)}</b> · {x.ref}</li>)}</ul>}
            <ul className="mt-2 divide-y divide-ink/5 text-sm">
              {d.payments.history.map((h) => <li key={h.ref + h.what} className="flex justify-between gap-2 py-1.5"><span>{h.course} — {h.what} <span className="text-xs text-ink/55">· {h.channel} · {fmtDateTime(h.date)} · {h.ref}</span></span><span className="whitespace-nowrap">{tk(h.amount)} <span className="text-xs text-ink/55">{h.status}</span>{h.receiptKey && <button type="button" className="ml-2 text-xs font-semibold text-shonar underline" onClick={() => setReceipt(h.receiptKey)}>Receipt</button>}</span></li>)}
              {!d.payments.history.length && <li className="py-1.5 text-ink/55">No payments.</li>}
            </ul>
          </section>
          <section className="rounded-2xl border border-ink/10 bg-white p-5">
            <h3 className="font-bold">Certificates</h3>
            <ul className="mt-2 text-sm">{d.certificates.map((c) => <li key={c.certificateNo}>{c.course} · <span className="font-mono">{c.certificateNo}</span>{c.revoked ? ' (revoked)' : ''} · {fmtDateTime(c.issuedAt)}</li>)}{!d.certificates.length && <li className="text-ink/55">None yet.</li>}</ul>
          </section>
        </div>
      </div>
      {receipt && <ReceiptModal receiptKey={receipt} onClose={() => setReceipt(null)} />}
    </div>
  );
}
