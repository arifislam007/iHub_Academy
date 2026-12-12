import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Loader2, Pencil, Plus, TicketPercent, Trash2, X } from 'lucide-react';
import { fmtDateTime, staffApi } from '../api';
import { useCourses } from '../courses';

type Coupon = {
  id: number;
  code: string;
  kind: 'percent' | 'amount';
  value: number;
  courseIds: number[];
  campaignIds: number[];
  startsAt: string | null;
  expiresAt: string | null;
  maxUses: number | null;
  active: boolean;
  note: string;
  createdBy: string | null;
  uses: number;
  paidUses: number;
  revenue: number;
  discountGiven: number;
};

type CampaignLite = { id: number; title: string; slug: string; courseBuiltin?: boolean };

type Form = {
  code: string; kind: 'percent' | 'amount'; value: string; courseIds: number[]; campaignIds: number[];
  startsAt: string; expiresAt: string; maxUses: string; note: string; active: boolean;
};

const empty: Form = { code: '', kind: 'percent', value: '10', courseIds: [], campaignIds: [], startsAt: '', expiresAt: '', maxUses: '', note: '', active: true };

const toLocal = (iso: string | null) => {
  if (!iso) return '';
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};

function state(k: Coupon) {
  const now = Date.now();
  if (!k.active) return { label: 'Off', tone: 'bg-ink/10 text-ink/60' };
  if (k.expiresAt && new Date(k.expiresAt).getTime() <= now) return { label: 'Expired', tone: 'bg-red-50 text-red-800' };
  if (k.startsAt && new Date(k.startsAt).getTime() > now) return { label: 'Scheduled', tone: 'bg-amber-100 text-amber-900' };
  if (k.maxUses !== null && k.uses >= k.maxUses) return { label: 'Used up', tone: 'bg-red-50 text-red-800' };
  return { label: 'Active', tone: 'bg-mint text-shonar' };
}

export function Coupons() {
  const { courses } = useCourses();
  const sellable = courses.filter((c) => !c.builtin);
  const [campaigns, setCampaigns] = useState<CampaignLite[]>([]);
  const [list, setList] = useState<Coupon[]>([]);
  const [editing, setEditing] = useState<{ id: number | null; form: Form } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    try {
      const [k, cp] = await Promise.all([
        staffApi<{ coupons: Coupon[] }>('/api/lms/admin/coupons'),
        staffApi<{ campaigns: CampaignLite[] }>('/api/lms/admin/campaigns'),
      ]);
      setList(k.coupons);
      setCampaigns(cp.campaigns.filter((x) => !x.courseBuiltin));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load');
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const run = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await fn();
      setNotice(ok);
      await load();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Action failed');
      return false;
    } finally {
      setBusy(false);
    }
  };

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    const f = editing.form;
    const body = {
      code: f.code, kind: f.kind, value: Number(f.value), courseIds: f.courseIds, campaignIds: f.campaignIds,
      startsAt: f.startsAt ? new Date(f.startsAt).toISOString() : null, expiresAt: f.expiresAt ? new Date(f.expiresAt).toISOString() : null,
      maxUses: f.maxUses === '' ? null : Number(f.maxUses), note: f.note, active: f.active,
    };
    const ok = await run(
      () => (editing.id ? staffApi(`/api/lms/admin/coupons/${editing.id}`, { method: 'PATCH', body }) : staffApi('/api/lms/admin/coupons', { method: 'POST', body })),
      editing.id ? `Coupon ${f.code.toUpperCase()} saved.` : `Coupon ${f.code.toUpperCase()} created.`
    );
    if (ok) setEditing(null);
  };

  const edit = (k: Coupon) => setEditing({
    id: k.id,
    form: { code: k.code, kind: k.kind, value: String(k.value), courseIds: k.courseIds, campaignIds: k.campaignIds, startsAt: toLocal(k.startsAt), expiresAt: toLocal(k.expiresAt), maxUses: k.maxUses === null ? '' : String(k.maxUses), note: k.note, active: k.active },
  });

  const remove = (k: Coupon) => {
    if (!window.confirm(k.uses ? `${k.code} was used ${k.uses} time(s), so it will be switched off (kept for your records). Continue?` : `Delete coupon ${k.code}?`)) return;
    run(() => staffApi(`/api/lms/admin/coupons/${k.id}`, { method: 'DELETE' }), k.uses ? `${k.code} switched off.` : `${k.code} deleted.`);
  };

  const toggle = (ids: number[], id: number) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]);
  const scope = (k: Coupon) => {
    const parts = [];
    parts.push(k.courseIds.length ? k.courseIds.map((id) => courses.find((c) => c.id === id)?.title ?? `#${id}`).join(', ') : 'All paid courses');
    if (k.campaignIds.length) parts.push(`only via ${k.campaignIds.map((id) => campaigns.find((c) => c.id === id)?.title ?? `#${id}`).join(', ')}`);
    return parts.join(' · ');
  };

  return (
    <div className="space-y-6">
      {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      {notice && <p role="status" className="rounded-xl border border-shonar/30 bg-mint p-3 text-sm">{notice}</p>}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="max-w-3xl text-ink/70">Buyers type a coupon on a campaign page, the Enroll Online page or in the student portal. It is applied after any campaign offer price. The free computer course’s fees are fixed, so coupons do not apply to it.</p>
        <button type="button" className="brand-button-green px-5" onClick={() => setEditing({ id: null, form: empty })}><Plus className="h-5 w-5" aria-hidden="true" /> New coupon</button>
      </div>

      <div className="overflow-x-auto rounded-[1.5rem] border border-ink/10 bg-white">
        <table className="w-full min-w-[900px] text-sm">
          <thead className="bg-mint text-left">
            <tr><th className="p-3">Code</th><th className="p-3">Discount</th><th className="p-3">Works for</th><th className="p-3">Valid</th><th className="p-3 text-center">Used</th><th className="p-3 text-right">Discount given</th><th className="p-3">Status</th><th className="p-3" /></tr>
          </thead>
          <tbody>
            {list.map((k) => {
              const st = state(k);
              return (
                <tr key={k.id} className="border-t border-ink/5 align-top">
                  <td className="p-3"><span className="font-mono text-base font-bold">{k.code}</span>{k.note && <span className="block text-xs text-ink/55">{k.note}</span>}</td>
                  <td className="p-3 font-semibold">{k.kind === 'percent' ? `${k.value}% off` : `৳${k.value} off`}</td>
                  <td className="p-3 text-xs">{scope(k)}</td>
                  <td className="p-3 text-xs">{k.startsAt ? `From ${fmtDateTime(k.startsAt)}` : 'Now'}<br />{k.expiresAt ? `until ${fmtDateTime(k.expiresAt)}` : 'no end date'}</td>
                  <td className="p-3 text-center">{k.paidUses}{k.maxUses !== null ? ` / ${k.maxUses}` : ''}{k.uses > k.paidUses ? <span className="block text-xs text-ink/50">+{k.uses - k.paidUses} paying now</span> : null}</td>
                  <td className="p-3 text-right">৳{k.discountGiven.toLocaleString('en-US')}<span className="block text-xs text-ink/50">sales ৳{k.revenue.toLocaleString('en-US')}</span></td>
                  <td className="p-3"><span className={`pill text-xs ${st.tone}`}>{st.label}</span></td>
                  <td className="p-3">
                    <span className="flex gap-1">
                      <button type="button" className="rounded-lg p-1.5 hover:bg-mint" onClick={() => edit(k)} aria-label={`Edit ${k.code}`}><Pencil className="h-4 w-4" /></button>
                      <button type="button" className="rounded-lg p-1.5 text-red-700 hover:bg-red-50" onClick={() => remove(k)} aria-label={`Delete ${k.code}`}><Trash2 className="h-4 w-4" /></button>
                    </span>
                  </td>
                </tr>
              );
            })}
            {!list.length && <tr><td colSpan={8} className="p-8 text-center text-ink/60"><TicketPercent className="mx-auto mb-2 h-8 w-8 text-ink/30" aria-hidden="true" />No coupons yet.</td></tr>}
          </tbody>
        </table>
      </div>

      {editing && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-ink/50 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label="Coupon">
          <form onSubmit={save} className="max-h-[92vh] w-full max-w-2xl overflow-y-auto rounded-t-[1.75rem] bg-white p-6 shadow-2xl sm:rounded-[1.75rem]">
            <div className="mb-5 flex items-center justify-between"><h2 className="text-xl font-bold">{editing.id ? `Edit ${editing.form.code}` : 'New coupon'}</h2><button type="button" className="rounded-full p-2 hover:bg-mint" onClick={() => setEditing(null)} aria-label="Close"><X className="h-5 w-5" /></button></div>
            {(() => {
              const f = editing.form;
              const set = (p: Partial<Form>) => setEditing({ ...editing, form: { ...f, ...p } });
              return (
                <div className="grid gap-4 sm:grid-cols-2">
                  <label className="block text-sm font-semibold">Code
                    <input className="form-field mt-1 font-mono uppercase" value={f.code} onChange={(e) => set({ code: e.target.value.toUpperCase().replace(/\s/g, '') })} maxLength={30} placeholder="WINTER20" required />
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="block text-sm font-semibold">Type
                      <select className="form-field mt-1" value={f.kind} onChange={(e) => set({ kind: e.target.value as Form['kind'] })}><option value="percent">% off</option><option value="amount">৳ off</option></select>
                    </label>
                    <label className="block text-sm font-semibold">{f.kind === 'percent' ? 'Percent' : 'Taka'}
                      <input className="form-field mt-1" type="number" min={1} max={f.kind === 'percent' ? 100 : 100000} value={f.value} onChange={(e) => set({ value: e.target.value })} required />
                    </label>
                  </div>
                  <label className="block text-sm font-semibold">Starts (optional)<input type="datetime-local" className="form-field mt-1" value={f.startsAt} onChange={(e) => set({ startsAt: e.target.value })} /></label>
                  <label className="block text-sm font-semibold">Expires (optional)<input type="datetime-local" className="form-field mt-1" value={f.expiresAt} onChange={(e) => set({ expiresAt: e.target.value })} /></label>
                  <label className="block text-sm font-semibold">Max uses (optional)<input type="number" min={1} className="form-field mt-1" value={f.maxUses} onChange={(e) => set({ maxUses: e.target.value })} placeholder="No limit" /></label>
                  <label className="block text-sm font-semibold">Note (staff only)<input className="form-field mt-1" value={f.note} maxLength={200} onChange={(e) => set({ note: e.target.value })} placeholder="e.g. Facebook ad, Dec" /></label>
                  <fieldset className="sm:col-span-2">
                    <legend className="mb-1.5 text-sm font-semibold">Courses <span className="font-normal text-ink/55">(none ticked = all paid courses)</span></legend>
                    <div className="flex flex-wrap gap-2">
                      {sellable.map((c) => (
                        <label key={c.id} className={`flex cursor-pointer items-center gap-2 rounded-xl px-3 py-2 text-sm ring-1 ${f.courseIds.includes(c.id) ? 'bg-mint ring-shonar' : 'ring-ink/15'}`}>
                          <input type="checkbox" className="accent-[var(--brand-green)]" checked={f.courseIds.includes(c.id)} onChange={() => set({ courseIds: toggle(f.courseIds, c.id) })} /> {c.title}
                        </label>
                      ))}
                    </div>
                  </fieldset>
                  <fieldset className="sm:col-span-2">
                    <legend className="mb-1.5 text-sm font-semibold">Only through campaigns <span className="font-normal text-ink/55">(none ticked = also on Enroll Online and the portal)</span></legend>
                    <div className="flex flex-wrap gap-2">
                      {campaigns.map((c) => (
                        <label key={c.id} className={`flex cursor-pointer items-center gap-2 rounded-xl px-3 py-2 text-sm ring-1 ${f.campaignIds.includes(c.id) ? 'bg-mint ring-shonar' : 'ring-ink/15'}`}>
                          <input type="checkbox" className="accent-[var(--brand-green)]" checked={f.campaignIds.includes(c.id)} onChange={() => set({ campaignIds: toggle(f.campaignIds, c.id) })} /> {c.title}
                        </label>
                      ))}
                      {!campaigns.length && <span className="text-sm text-ink/50">No campaigns yet.</span>}
                    </div>
                  </fieldset>
                  <label className="flex items-center gap-2 text-sm font-semibold sm:col-span-2"><input type="checkbox" className="h-5 w-5 accent-[var(--brand-green)]" checked={f.active} onChange={(e) => set({ active: e.target.checked })} /> Active</label>
                  <div className="flex justify-end gap-3 sm:col-span-2">
                    <button type="button" className="brand-button-secondary px-5" onClick={() => setEditing(null)}>Cancel</button>
                    <button type="submit" className="brand-button-green px-6" disabled={busy}>{busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />} Save</button>
                  </div>
                </div>
              );
            })()}
          </form>
        </div>
      )}
    </div>
  );
}
