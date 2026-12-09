import { useEffect, useState } from 'react';
import { Download, Mail } from 'lucide-react';
import { fmtDateTime, staffApi, staffFetch } from '../api';

type ContactRow = { id: number; name: string; email: string; message: string; created_at: string };

export function Contacts() {
  const [rows, setRows] = useState<ContactRow[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    staffApi<ContactRow[]>('/api/contacts').then(setRows).catch((e) => setError(e.message));
  }, []);

  const download = async () => {
    try {
      const res = await staffFetch('/api/contacts/export');
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download = 'contacts_export.csv';
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Download failed');
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <button type="button" className="brand-button-secondary px-4 py-2 text-sm" onClick={download} disabled={!rows?.length}>
          <Download className="h-4 w-4" aria-hidden="true" /> Download CSV
        </button>
      </div>
      {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      {rows && !rows.length && (
        <div className="rounded-[1.75rem] border border-ink/10 bg-white p-10 text-center text-ink/60">
          <Mail className="mx-auto h-10 w-10 text-ink/30" aria-hidden="true" />
          <p className="mt-3">No contact messages yet.</p>
        </div>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        {rows?.map((c) => (
          <article key={c.id} className="rounded-3xl border border-ink/10 bg-white p-5">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="font-bold">{c.name}</h2>
              <span className="text-xs text-ink/50">{fmtDateTime(c.created_at)}</span>
            </div>
            <a className="text-sm text-shonar underline" href={`mailto:${c.email}`}>{c.email}</a>
            <p className="font-bangla mt-3 whitespace-pre-wrap text-ink/80">{c.message}</p>
          </article>
        ))}
      </div>
    </div>
  );
}
