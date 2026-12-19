import { useEffect, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { api, ApiError } from './api';
import { Spinner } from './ui';
import { PrintReceiptButton, ReceiptPrintCopy, ReceiptSheet, type ReceiptData } from '../app/components/Receipt';

/** #/receipt/:key — the student's own money receipt, ready to print. */
export function ReceiptView({ receiptKey }: { receiptKey: string }) {
  const [receipt, setReceipt] = useState<ReceiptData | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api<{ receipt: ReceiptData }>(`/me/receipts/${encodeURIComponent(receiptKey)}`)
      .then((r) => setReceipt(r.receipt))
      .catch((e) => setError(e instanceof ApiError ? e.message : 'রসিদ লোড করা যায়নি।'));
  }, [receiptKey]);

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <a href="#/profile" className="inline-flex items-center gap-1 text-sm font-semibold text-shonar hover:underline">
          <ArrowLeft className="h-4 w-4" aria-hidden="true" /> প্রোফাইলে ফিরুন
        </a>
        {receipt && <PrintReceiptButton className="brand-button-primary px-4 py-2 text-sm" />}
      </div>
      {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      {!receipt && !error && <Spinner />}
      {receipt && (
        <>
          <ReceiptSheet r={receipt} />
          <ReceiptPrintCopy r={receipt} />
          <p className="text-center text-xs text-ink/60">PDF হিসেবে রাখতে “প্রিন্ট” চেপে প্রিন্টারের জায়গায় “Save as PDF” বেছে নিন।</p>
        </>
      )}
    </div>
  );
}
