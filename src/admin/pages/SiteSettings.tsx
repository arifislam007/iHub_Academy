import { useEffect, useState, type FormEvent } from 'react';
import { Loader2, RotateCcw } from 'lucide-react';
import { fmtDateTime, staffApi } from '../api';

type Site = {
  helpline: string; whatsapp: string; email: string; address: string; addressShort: string; addressBn: string; officeHours: string;
  mapUrl: string; facebook: string; instagram: string; youtube: string; linkedin: string; brochureUrl: string; updatedBy?: string | null; updatedAt?: string | null;
};

const FIELDS: { key: keyof Site; label: string; hint?: string; group: string }[] = [
  { key: 'helpline', label: 'Helpline number', group: 'Contact' },
  { key: 'whatsapp', label: 'WhatsApp number', hint: 'International form, e.g. 8801XXXXXXXXX. Empty = the floating button calls the helpline.', group: 'Contact' },
  { key: 'email', label: 'Email', group: 'Contact' },
  { key: 'officeHours', label: 'Office hours', group: 'Contact' },
  { key: 'address', label: 'Address (contact section)', group: 'Address' },
  { key: 'addressShort', label: 'Short address (footer)', hint: 'Fix the metro pillar number here (303 or 304).', group: 'Address' },
  { key: 'addressBn', label: 'Address in Bangla (learning portal)', group: 'Address' },
  { key: 'mapUrl', label: 'Google Maps link', hint: 'Starts with https://', group: 'Address' },
  { key: 'facebook', label: 'Facebook page', hint: 'Empty = hidden', group: 'Social' },
  { key: 'instagram', label: 'Instagram', hint: 'Empty = hidden', group: 'Social' },
  { key: 'youtube', label: 'YouTube', hint: 'Empty = hidden', group: 'Social' },
  { key: 'linkedin', label: 'LinkedIn', hint: 'Empty = hidden', group: 'Social' },
  { key: 'brochureUrl', label: 'Brochure (PDF) link', hint: 'A site path like /sombhabona_courses.pdf or an https:// link', group: 'Website' },
];

/** Contact details, address, social links and brochure shown on the website and portal. */
export function SiteSettings() {
  const [site, setSite] = useState<Site | null>(null);
  const [defaults, setDefaults] = useState<Site | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    staffApi<{ settings: Site; defaults: Site }>('/api/lms/admin/site-settings')
      .then((r) => {
        setSite(r.settings);
        setDefaults(r.defaults);
      })
      .catch((e) => setMsg({ ok: false, text: e instanceof Error ? e.message : 'Could not load.' }));
  }, []);

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!site) return;
    setBusy(true);
    setMsg(null);
    try {
      const r = await staffApi<{ settings: Site }>('/api/lms/admin/site-settings', { method: 'PUT', body: site });
      setSite(r.settings);
      setMsg({ ok: true, text: 'Saved. The website shows the new details within a few minutes.' });
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Could not save.' });
    } finally {
      setBusy(false);
    }
  };

  if (!site) return msg ? <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">{msg.text}</p> : <Loader2 className="h-8 w-8 animate-spin text-shonar" aria-label="Loading" />;
  const groups = [...new Set(FIELDS.map((f) => f.group))];

  return (
    <form onSubmit={save} className="max-w-3xl space-y-6">
      {groups.map((g) => (
        <fieldset key={g} className="rounded-2xl border border-ink/10 bg-white p-5">
          <legend className="px-1 text-lg font-bold">{g}</legend>
          <div className="grid gap-4 sm:grid-cols-2">
            {FIELDS.filter((f) => f.group === g).map((f) => (
              <label key={f.key} className="block text-sm font-semibold">
                <span className="flex items-center justify-between gap-2">
                  {f.label}
                  {defaults && site[f.key] !== defaults[f.key] && (
                    <button type="button" className="inline-flex items-center gap-1 text-xs font-normal text-ink/55 hover:text-shonar" onClick={() => setSite({ ...site, [f.key]: defaults[f.key] })} title={`Default: ${defaults[f.key] || '(empty)'}`}>
                      <RotateCcw className="h-3 w-3" aria-hidden="true" /> default
                    </button>
                  )}
                </span>
                <input className="form-field mt-1 py-2" value={String(site[f.key] ?? '')} onChange={(e) => setSite({ ...site, [f.key]: e.target.value })} />
                {f.hint && <span className="mt-1 block text-xs font-normal text-ink/55">{f.hint}</span>}
              </label>
            ))}
          </div>
        </fieldset>
      ))}
      {msg && <p role="status" className={`rounded-xl p-3 text-sm ${msg.ok ? 'bg-mint' : 'bg-red-50 text-red-800'}`}>{msg.text}</p>}
      <div className="flex flex-wrap items-center gap-3">
        <button type="submit" className="brand-button-green px-6" disabled={busy}>{busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />} Save site details</button>
        {site.updatedAt && <span className="text-xs text-ink/55">Last saved {fmtDateTime(site.updatedAt)}{site.updatedBy ? ` by ${site.updatedBy}` : ''}</span>}
      </div>
    </form>
  );
}
