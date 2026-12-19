import { useEffect, useState, type FormEvent } from 'react';
import { Mail, X } from 'lucide-react';
import { staffApi } from '../api';
import { PrintReceiptButton, ReceiptPrintCopy, ReceiptSheet, type ReceiptData } from '../../app/components/Receipt';

type One = { receipt: ReceiptData; registeredEmail: string | null };
type Many = { receipts: ReceiptData[]; registeredEmail: string | null };

/**
 * Money receipt for staff: view, print, or email it to the student.
 * Give a receipt key (one payment), or a free-course registration id (its paid fees, one or two receipts).
 */
export function ReceiptModal({ receiptKey, registrationId, onClose }: { receiptKey?: string; registrationId?: number; onClose: () => void }) {
  const [receipts, setReceipts] = useState<ReceiptData[] | null>(null);
  const [index, setIndex] = useState(0);
  const [registered, setRegistered] = useState<string | null>(null);
  const [to, setTo] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    const load = receiptKey
      ? staffApi<One>(`/api/lms/admin/receipts/${encodeURIComponent(receiptKey)}`).then((r) => ({ receipts: [r.receipt], registeredEmail: r.registeredEmail }))
      : staffApi<Many>(`/api/lms/admin/receipts?registrationId=${registrationId}`);
    load
      .then((r) => {
        setReceipts(r.receipts);
        setRegistered(r.registeredEmail);
        setTo(r.registeredEmail ?? '');
      })
      .catch((e) => setError(e instanceof Error ? e.message : 'Could not load the receipt.'));
  }, [receiptKey, registrationId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const receipt = receipts?.[index] ?? null;

  async function send(e: FormEvent) {
    e.preventDefault();
    if (!receipt) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const typed = to.trim();
      const out = await staffApi<{ to: string }>(`/api/lms/admin/receipts/${receipt.key}/email`, {
        method: 'POST',
        body: typed && typed !== registered ? { to: typed } : {},
      });
      setNotice(`Receipt ${receipt.receiptNo} emailed to ${out.to}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'The email could not be sent.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-ink/50 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-labelledby="receipt-title">
      <div className="max-h-[94vh] w-full max-w-3xl overflow-y-auto rounded-t-[1.75rem] bg-cream p-4 shadow-2xl sm:rounded-[1.75rem] sm:p-6">
        <div className="flex items-start justify-between gap-3">
          <h2 id="receipt-title" className="text-lg font-bold">Money receipt</h2>
          <button type="button" className="rounded-full p-2 hover:bg-mint" onClick={onClose} aria-label="Close"><X className="h-5 w-5" /></button>
        </div>

        {!receipts && !error && <p className="mt-4 text-sm text-ink/60">Loading…</p>}
        {receipts && receipts.length === 0 && <p className="mt-4 text-sm text-ink/60">No fee has been received for this registration yet, so there is no receipt.</p>}

        {receipts && receipts.length > 1 && (
          <div className="mt-3 flex flex-wrap gap-2" role="tablist" aria-label="Receipts">
            {receipts.map((r, i) => (
              <button
                key={r.key}
                type="button"
                role="tab"
                aria-selected={i === index}
                className={`rounded-full px-3 py-1.5 text-xs font-semibold ${i === index ? 'bg-shonar text-white' : 'bg-white ring-1 ring-ink/15'}`}
                onClick={() => { setIndex(i); setNotice(''); }}
              >
                {r.receiptNo} · ৳{r.total.toLocaleString('en-US')}
              </button>
            ))}
          </div>
        )}

        {receipt && (
          <>
            <div className="mt-4">
              <ReceiptSheet r={receipt} />
              <ReceiptPrintCopy r={receipt} />
            </div>

            <form onSubmit={send} className="mt-4 rounded-2xl bg-white p-4 ring-1 ring-ink/10">
              <div className="flex flex-wrap items-end gap-3">
                <label className="min-w-56 flex-1 text-sm font-semibold">
                  Email to
                  <input
                    type="email"
                    className="form-field mt-1 py-2.5"
                    value={to}
                    maxLength={254}
                    onChange={(e) => setTo(e.target.value)}
                    placeholder={registered ? undefined : 'No email on file — type one'}
                  />
                </label>
                <button type="submit" className="brand-button-green inline-flex items-center gap-2 px-4 py-2.5 text-sm" disabled={busy || !to.trim()}>
                  <Mail className="h-4 w-4" aria-hidden="true" /> {busy ? 'Sending…' : 'Send receipt'}
                </button>
                <PrintReceiptButton className="brand-button-secondary px-4 py-2.5 text-sm" />
              </div>
              <p className="mt-2 text-xs text-ink/60">
                {registered ? `Registered email: ${registered}. Change it above to send a copy somewhere else.` : 'This student has no email on file.'}
              </p>
            </form>
          </>
        )}

        {notice && <p role="status" className="mt-3 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">{notice}</p>}
        {error && <p role="alert" className="mt-3 rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      </div>
    </div>
  );
}
