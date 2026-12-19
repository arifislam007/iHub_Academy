import { useEffect } from 'react';
import { createPortal } from 'react-dom';
import { Printer } from 'lucide-react';

/** One money receipt, as the API returns it (backend/receipts.js). */
export type ReceiptData = {
  key: string;
  receiptNo: string;
  ref: string;
  date: string;
  name: string;
  phone: string;
  email: string | null;
  course: string;
  courseBn: string;
  batch: string;
  regNo: string | null;
  items: { label: string; labelBn: string; amount: number }[];
  discount: number;
  coupon: string | null;
  channel: string;
  method: string | null;
  trxId: string | null;
  receivedBy: string | null;
  total: number;
  paidBy: string;
  inWords: string;
  org: { name: string; nameBn: string; address: string; addressBn: string; phone: string; email: string };
};

const tk = (n: number) => `৳${Number(n).toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
const when = (d: string) =>
  new Date(d).toLocaleString('en-GB', { timeZone: 'Asia/Dhaka', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

function Field({ en, bnLabel, value }: { en: string; bnLabel: string; value: string }) {
  return (
    <div className="flex gap-2 py-1 text-sm">
      <span className="w-36 shrink-0 text-ink/60">
        {bnLabel} <span className="text-[11px]">/ {en}</span>
      </span>
      <span className="min-w-0 font-semibold break-words">{value}</span>
    </div>
  );
}

/** The receipt itself: the same on screen, in print and (closely) in the email. */
export function ReceiptSheet({ r }: { r: ReceiptData }) {
  return (
    <article className="receipt-sheet font-bangla relative mx-auto w-full max-w-2xl overflow-hidden rounded-2xl border border-ink/15 bg-white text-ink">
      <header className="flex flex-wrap items-start justify-between gap-4 border-b-4 border-shonar p-6">
        <div className="min-w-0">
          <img src="/brand/logo.png" alt={`${r.org.name} — ${r.org.nameBn}`} width={640} height={357} className="h-20 w-auto" />
          <p className="mt-2 text-sm font-bold text-shonar">{r.org.nameBn}</p>
          <p className="mt-0.5 text-xs text-ink/70">{r.org.addressBn || r.org.address}</p>
          <p className="text-xs text-ink/70">
            {r.org.phone}
            {r.org.email ? ` · ${r.org.email}` : ''}
          </p>
        </div>
        <div className="sm:text-right">
          <p className="inline-block rounded-lg bg-shonar px-3 py-1 text-sm font-bold tracking-wide text-white">MONEY RECEIPT</p>
          <p className="mt-1 text-sm font-semibold">মানি রিসিপ্ট</p>
          <p className="mt-2 font-mono text-sm">{r.receiptNo}</p>
          <p className="text-xs text-ink/60">{when(r.date)}</p>
        </div>
      </header>

      <div className="p-6">
        <p className="mb-2 text-sm text-ink/70">ধন্যবাদের সাথে গ্রহণ করা হলো / Received with thanks from</p>
        <div className="grid gap-x-6 sm:grid-cols-2">
          <Field bnLabel="নাম" en="Name" value={r.name} />
          <Field bnLabel="মোবাইল" en="Phone" value={r.phone} />
          <Field bnLabel="কোর্স" en="Course" value={r.courseBn} />
          <Field bnLabel="ব্যাচ" en="Batch" value={r.batch} />
          {r.regNo && <Field bnLabel="রেজি. নং" en="Reg. no." value={r.regNo} />}
          <Field bnLabel="অর্ডার নং" en="Order no." value={r.ref} />
        </div>

        <table className="mt-5 w-full text-sm">
          <thead>
            <tr className="bg-mint text-left">
              <th className="rounded-l-lg p-2.5">বিবরণ / Description</th>
              <th className="rounded-r-lg p-2.5 text-right">টাকা / Amount</th>
            </tr>
          </thead>
          <tbody>
            {r.items.map((i) => (
              <tr key={i.label} className="border-b border-ink/10">
                <td className="p-2.5">
                  {i.labelBn} <span className="text-xs text-ink/60">/ {i.label}</span>
                </td>
                <td className="p-2.5 text-right">{tk(i.amount)}</td>
              </tr>
            ))}
            {r.discount > 0 && (
              <tr className="border-b border-ink/10">
                <td className="p-2.5">
                  ছাড় <span className="text-xs text-ink/60">/ Discount{r.coupon ? ` (${r.coupon})` : ''}</span>
                </td>
                <td className="p-2.5 text-right">−{tk(r.discount)}</td>
              </tr>
            )}
          </tbody>
          <tfoot>
            <tr>
              <td className="p-2.5 font-bold">মোট পরিশোধ / Total paid</td>
              <td className="p-2.5 text-right text-lg font-bold text-shonar">{tk(r.total)}</td>
            </tr>
          </tfoot>
        </table>
        <p className="mt-1 text-sm">
          <span className="text-ink/60">In words:</span> <b>{r.inWords}</b>
        </p>

        <div className="mt-5 grid gap-x-6 rounded-xl bg-cream p-3 sm:grid-cols-2">
          <Field bnLabel="পরিশোধ" en="Paid by" value={r.paidBy} />
          {r.trxId && <Field bnLabel="ট্রানজেকশন" en="Transaction ID" value={r.trxId} />}
          {r.receivedBy && <Field bnLabel="গ্রহণকারী" en="Received by" value={r.receivedBy} />}
        </div>
      </div>

      <footer className="flex flex-wrap items-end justify-between gap-3 border-t border-ink/10 px-6 py-4 text-xs text-ink/60">
        <p>কম্পিউটারে তৈরি রসিদ — স্বাক্ষরের প্রয়োজন নেই।<br />This is a computer-generated receipt and needs no signature.</p>
        <span className="rotate-[-8deg] rounded-lg border-2 border-shonar px-3 py-1 text-base font-bold tracking-widest text-shonar">PAID</span>
      </footer>
    </article>
  );
}

/**
 * A copy of the receipt placed straight under <body>, shown only when printing.
 * While it is on the page, printing (button or Ctrl+P) prints just the receipt.
 */
export function ReceiptPrintCopy({ r }: { r: ReceiptData }) {
  useEffect(() => () => document.body.classList.remove('printing-receipt'), []);
  return createPortal(
    <div className="receipt-print-root">
      <ReceiptSheet r={r} />
    </div>,
    document.body
  );
}

export function printReceipt() {
  document.body.classList.add('printing-receipt');
  const done = () => document.body.classList.remove('printing-receipt');
  window.addEventListener('afterprint', done, { once: true });
  window.print();
}

export function PrintReceiptButton({ className = '' }: { className?: string }) {
  return (
    <button type="button" className={`inline-flex items-center gap-2 ${className}`} onClick={printReceipt}>
      <Printer className="h-4 w-4" aria-hidden="true" /> প্রিন্ট / Print
    </button>
  );
}
