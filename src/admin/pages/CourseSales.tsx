import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Award, ExternalLink, Loader2, RefreshCw, ShoppingBag } from 'lucide-react';
import { fmtDateTime, staffApi } from '../api';
import type { CourseRow } from '../courses';

type Order = {
  id: number;
  orderId: string;
  name: string;
  phone: string;
  batch: string;
  amount: number | null;
  channel: 'online' | 'cash' | 'free';
  source: 'web' | 'portal' | 'staff' | 'offers';
  status: 'paid' | 'initiated' | 'cash_due' | 'cancelled' | 'failed';
  method: string | null;
  bankTrxId: string | null;
  message: string | null;
  recordedBy: string | null;
  createdAt: string;
  listPrice: number | null;
  discount: number | null;
  couponCode: string | null;
  campaign: string | null;
};

type Orders = { totals: { paid: number; pending: number; revenue?: number }; orders: Order[]; onlinePayment: boolean };

const STATUS_TONE: Record<Order['status'], string> = {
  cash_due: 'bg-sunrise/40 text-ink',
  paid: 'bg-mint text-shonar',
  initiated: 'bg-amber-100 text-amber-900',
  cancelled: 'bg-ink/5 text-ink/60',
  failed: 'bg-red-50 text-red-800',
};

const SOURCE: Record<Order['source'], string> = { web: 'Website', portal: 'Student portal', staff: 'Centre', offers: 'Offers page' };

/** Price, sale switch, open batch and certificate name of a course, plus its payments. */
type BatchInfo = { batch: string; is_current: boolean; admission_open: boolean };

export function CourseSales({ course, batches, busy, run, isAdmin }: { course: CourseRow; batches: BatchInfo[]; busy: boolean; run: (fn: () => Promise<unknown>, ok: string) => Promise<boolean>; isAdmin: boolean }) {
  const current = batches.find((b) => b.is_current);
  const [form, setForm] = useState({
    price: String(course.price ?? 0),
    onSale: Boolean(course.onSale),
    certificateName: course.certificateName || course.title.toUpperCase(),
  });
  const [orders, setOrders] = useState<Orders | null>(null);
  const [error, setError] = useState('');

  const loadOrders = useCallback(() => {
    staffApi<Orders>(`/api/lms/admin/courses/${course.id}/orders`)
      .then(setOrders)
      .catch((e) => setError(e instanceof Error ? e.message : 'Failed to load payments'));
  }, [course.id]);

  useEffect(() => {
    loadOrders();
  }, [loadOrders]);

  const save = (e: FormEvent) => {
    e.preventDefault();
    run(
      () => staffApi(`/api/lms/admin/courses/${course.id}`, { method: 'PATCH', body: { price: Number(form.price || 0), onSale: form.onSale, certificateName: form.certificateName } }),
      form.onSale ? 'Saved. The course is on sale on the website and in the student portal.' : 'Saved. The course is not on sale.'
    );
  };

  const reverify = (o: Order) =>
    run(async () => {
      await staffApi(`/api/lms/admin/orders/${o.id}/reverify`, { method: 'POST' });
      loadOrders();
    }, `Checked ${o.orderId} with shurjoPay again.`);

  const published = course.status === 'published';

  return (
    <div className="rounded-[1.75rem] border border-ink/10 bg-white p-5 sm:p-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h3 className="flex items-center gap-2 text-lg font-bold"><ShoppingBag className="h-5 w-5 text-shonar" aria-hidden="true" /> Online sales &amp; certificate</h3>
        {course.onSale && published && (
          <a className="brand-button-secondary px-4 py-2 text-sm" href="/#enroll" target="_blank" rel="noreferrer">
            <ExternalLink className="h-4 w-4" aria-hidden="true" /> Open the course page
          </a>
        )}
      </div>

      {isAdmin ? (
        <form onSubmit={save} className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          <label className="block text-sm font-semibold">
            Course fee (৳)
            <input className="form-field mt-1" type="number" min={0} max={100000} step="1" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })} />
            <span className="mt-1 block text-xs font-normal text-ink/55">0 = free. The certificate is included.</span>
          </label>
          <div className="block text-sm font-semibold">
            Buyers join
            <p className={`mt-1 rounded-xl px-3 py-2.5 font-normal ${current ? (current.admission_open ? 'bg-mint' : 'bg-amber-50 text-amber-900') : 'bg-amber-50 text-amber-900'}`}>
              {current ? `${current.batch}${current.admission_open ? '' : ' (admission closed)'}` : 'No current batch'}
            </p>
            <a href="#batches" className="mt-1 block text-xs font-normal text-shonar underline">The current batch — change on Batches</a>
          </div>
          <label className="block text-sm font-semibold xl:col-span-2">
            Course name on the certificate (English)
            <input className="form-field mt-1" value={form.certificateName} maxLength={150} onChange={(e) => setForm({ ...form, certificateName: e.target.value })} />
            <span className="mt-1 block text-xs font-normal text-ink/55"><Award className="mr-1 inline h-3.5 w-3.5" aria-hidden="true" />Printed in capitals. Issued when a trainer approves completion.</span>
          </label>
          <label className={`flex items-center gap-3 rounded-xl p-3 ring-1 md:col-span-2 xl:col-span-3 ${form.onSale ? 'bg-mint ring-shonar' : 'ring-ink/15'}`}>
            <input type="checkbox" className="h-5 w-5 accent-[var(--brand-green)]" checked={form.onSale} onChange={(e) => setForm({ ...form, onSale: e.target.checked })} disabled={!published} />
            <span>
              <span className="block font-semibold">On sale</span>
              <span className="block text-xs text-ink/60">{published ? 'Shown on the website (Enroll Online) and in every student’s portal (আরও কোর্স). Buyers are added to the batch above after payment.' : 'Publish the course first.'}</span>
            </span>
          </label>
          <div className="flex items-end">
            <button type="submit" className="brand-button-green w-full" disabled={busy}>{busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />} Save</button>
          </div>
          {orders && !orders.onlinePayment && Number(form.price) > 0 && (
            <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900 md:col-span-2 xl:col-span-4">Online payment (shurjoPay) is not set up on this server, so paid courses cannot be bought online yet. Free courses and cash at the centre still work.</p>
          )}
        </form>
      ) : (
        <p className="text-sm text-ink/70">
          {course.onSale ? `On sale: ৳${course.price} · batch ${course.saleBatch}` : 'Not on sale.'} Only an admin can change the price and sale settings.
        </p>
      )}

      <div className="mt-6">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-3">
          <h4 className="font-bold">
            Payments{orders ? ` — ${orders.totals.paid} paid${orders.totals.revenue !== undefined ? ` (৳${orders.totals.revenue.toLocaleString('en-US')})` : ''}${orders.totals.pending ? `, ${orders.totals.pending} pending` : ''}` : ''}
          </h4>
          <button type="button" className="brand-button-secondary px-3 py-1.5 text-xs" onClick={loadOrders}><RefreshCw className="h-3.5 w-3.5" aria-hidden="true" /> Refresh</button>
        </div>
        {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p>}
        {orders && !orders.orders.length && <p className="rounded-xl bg-cream p-4 text-center text-sm text-ink/60">No payments yet.</p>}
        {orders && orders.orders.length > 0 && (
          <div className="max-h-[50vh] overflow-auto rounded-xl border border-ink/10">
            <table className="w-full min-w-[760px] text-sm">
              <thead className="sticky top-0 bg-mint text-left">
                <tr><th className="p-2">When</th><th className="p-2">Student</th><th className="p-2">Batch</th><th className="p-2">How</th><th className="p-2 text-right">Amount</th><th className="p-2">Status</th><th className="p-2" /></tr>
              </thead>
              <tbody>
                {orders.orders.map((o) => (
                  <tr key={o.id} className="border-t border-ink/5 align-top">
                    <td className="p-2 text-xs">{fmtDateTime(o.createdAt)}<span className="block font-mono text-ink/50">{o.orderId}</span></td>
                    <td className="p-2"><span className="font-semibold">{o.name}</span><span className="block text-xs text-ink/60">{o.phone}</span></td>
                    <td className="p-2 text-xs">{o.batch}</td>
                    <td className="p-2 text-xs">
                      {o.channel === 'cash' ? `Cash${o.recordedBy ? ` · ${o.recordedBy}` : ''}` : o.channel === 'free' ? 'Free' : `Online${o.method ? ` · ${o.method}` : ''}`}
                      <span className="block text-ink/50">{SOURCE[o.source]}{o.bankTrxId ? ` · ${o.bankTrxId}` : ''}</span>
                      {(o.campaign || o.couponCode) && <span className="block text-shonar">{o.campaign ? `Campaign ${o.campaign}` : ''}{o.campaign && o.couponCode ? ' · ' : ''}{o.couponCode ? `Coupon ${o.couponCode}` : ''}</span>}
                    </td>
                    <td className="p-2 text-right font-semibold">{o.amount === null ? '—' : `৳${o.amount.toLocaleString('en-US')}`}{o.discount ? <span className="block text-xs font-normal text-ink/50">−৳{o.discount} off ৳{o.listPrice}</span> : null}</td>
                    <td className="p-2"><span className={`pill text-xs ${STATUS_TONE[o.status]}`}>{o.status === 'initiated' ? 'pending' : o.status === 'cash_due' ? 'waiting for cash' : o.status}</span>{o.message && o.status !== 'paid' && <span className="mt-1 block text-xs text-ink/50">{o.message}</span>}</td>
                    <td className="p-2">
                      {isAdmin && o.channel === 'online' && o.status !== 'paid' && (
                        <button type="button" className="brand-button-secondary px-2.5 py-1 text-xs" onClick={() => reverify(o)} disabled={busy}>Check again</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
