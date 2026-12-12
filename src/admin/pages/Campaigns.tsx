import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  ArrowDown, ArrowUp, Copy, Eye, EyeOff, ExternalLink, ImagePlus, Loader2, Megaphone, Plus, Save, Trash2, X,
} from 'lucide-react';
import { apiBase } from '../../app/lib/freeCourse';
import { fmtDateTime, staffApi, uploadFile } from '../api';
import { useCourses } from '../courses';
import { CampaignPage, type CampaignContent, type CampaignPayload, type SectionId } from '../../app/components/CampaignPage';
import { SheetUpload, type SheetError } from './SheetUpload';
import { FileSpreadsheet, Download } from 'lucide-react';

type CsvImport = {
  errors: SheetError[];
  problems: string[];
  notes?: string[];
  settings: { title?: string; slug?: string; course?: string; offerPrice?: number | null; offerEndsAt?: string | null; startsAt?: string | null; endsAt?: string | null };
  fields: string[];
  counts: { curriculum: number | null; highlights: number | null; faq: number | null; audience: number | null };
  headline: string | null;
  course?: { id: number; title: string } | null;
  slug?: string;
  campaign?: Campaign;
};

const SAMPLE_CSV = '/samples/campaign-sample.csv';

/** What the file will set, shown before importing. */
function CsvPreview({ p }: { p: CsvImport }) {
  const s = p.settings;
  const when = (iso?: string | null) => (iso ? fmtDateTime(iso) : 'none');
  const counts = Object.entries(p.counts).filter(([, n]) => n !== null).map(([k, n]) => `${n} ${k}`);
  return (
    <div className="space-y-2 rounded-xl bg-mint/60 p-3 text-sm">
      {p.course !== undefined && <p><span className="font-semibold">Course:</span> {p.course ? p.course.title : '—'} · <span className="font-semibold">Link:</span> <span className="font-mono">{p.slug || '—'}</span></p>}
      {s.title && <p><span className="font-semibold">Name:</span> {s.title}</p>}
      {p.headline && <p className="font-bangla"><span className="font-semibold">Headline:</span> {p.headline}</p>}
      {(s.offerPrice !== undefined || s.offerEndsAt !== undefined) && (
        <p><span className="font-semibold">Offer:</span> {s.offerPrice === null || s.offerPrice === undefined ? 'regular fee' : `৳${s.offerPrice}`}{s.offerEndsAt !== undefined ? ` · ends ${when(s.offerEndsAt)}` : ''}</p>
      )}
      {(s.startsAt !== undefined || s.endsAt !== undefined) && <p><span className="font-semibold">Campaign dates:</span> {when(s.startsAt)} → {when(s.endsAt)}</p>}
      <p><span className="font-semibold">Fields in the file:</span> {p.fields.length ? p.fields.join(', ') : 'none'}{counts.length ? ` (${counts.join(', ')})` : ''}</p>
      {p.problems.length > 0 && <p className="font-semibold text-red-700">{p.problems.join(' ')}</p>}
      {p.notes?.map((n) => <p key={n} className="text-ink/60">{n}</p>)}
    </div>
  );
}

const csvIntro = (
  <>
    <p>Three columns: <strong>Field</strong>, <strong>Value</strong>, <strong>Extra</strong> — one line per value. Repeat list lines (<code>curriculum_item</code>, <code>highlight</code>, <code>faq</code>…) for more items; for <code>highlight</code> and <code>faq</code> put the text/answer in Extra. Dates as <code>2027-01-31 23:59</code> (Bangladesh time). Lines starting with <code>#</code> are ignored. Write in Bangla or English; save from Excel as .xlsx or “CSV UTF-8”.</p>
  </>
);

type Campaign = {
  id: number;
  slug: string;
  title: string;
  courseId: number;
  status: 'draft' | 'live' | 'ended';
  content: CampaignContent;
  offerPrice: number | null;
  offerEndsAt: string | null;
  startsAt: string | null;
  endsAt: string | null;
  bannerUrl: string | null;
  views: number;
  createdBy: string | null;
  updatedAt: string;
  courseTitle?: string;
  courseBuiltin?: boolean;
  coursePrice?: number;
  paid?: number;
  revenue?: number;
  pending?: number;
};

const SECTION_LABEL: Record<SectionId, string> = {
  hero: 'Top banner (headline, button, price)',
  facts: 'Quick facts (start date, time, duration)',
  curriculum: 'What you will learn',
  highlights: 'Highlights / benefits',
  info: 'Dark info block (e.g. NSDA / bonus)',
  audience: 'Who it is for',
  pricing: 'Price & enrolment form',
  faq: 'FAQ',
  contact: 'Contact & address',
};

const STATUS_TONE = { draft: 'bg-amber-100 text-amber-900', live: 'bg-mint text-shonar', ended: 'bg-ink/10 text-ink/60' };

const toLocal = (iso: string | null) => {
  if (!iso) return '';
  const d = new Date(iso);
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
};
const fromLocal = (v: string) => (v ? new Date(v).toISOString() : null);
const lines = (a: string[]) => a.join('\n');
const toLines = (s: string) => s.split('\n').map((x) => x.trim()).filter(Boolean);
const pageUrl = (slug: string) => `${window.location.origin}/${slug === 'free-computer' ? '#free-computer' : `#c/${slug}`}`;

export function Campaigns() {
  const [list, setList] = useState<Campaign[]>([]);
  const [openId, setOpenId] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);
  const [copying, setCopying] = useState<Campaign | null>(null);
  const [csvNew, setCsvNew] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    try {
      setList((await staffApi<{ campaigns: Campaign[] }>('/api/lms/admin/campaigns')).campaigns);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load');
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  if (openId) {
    return <Editor id={openId} onClose={() => { setOpenId(null); load(); }} onNotice={setNotice} />;
  }

  return (
    <div className="space-y-6">
      {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      {notice && <p role="status" className="rounded-xl border border-shonar/30 bg-mint p-3 text-sm">{notice}</p>}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-ink/70">Each campaign is a landing page for one course, with its own link, offer price and countdown. Coupons are on the Coupons page.</p>
        <span className="flex flex-wrap gap-2">
          <button type="button" className="brand-button-secondary px-5" onClick={() => setCsvNew(true)}><FileSpreadsheet className="h-5 w-5" aria-hidden="true" /> Upload from CSV</button>
          <button type="button" className="brand-button-green px-5" onClick={() => setCreating(true)}><Plus className="h-5 w-5" aria-hidden="true" /> New campaign</button>
        </span>
      </div>

      {csvNew && <CsvNewCampaign onClose={() => setCsvNew(false)} onCreated={(c) => { setCsvNew(false); setNotice(`“${c.title}” created from the file as a draft.`); setOpenId(c.id); }} />}

      <div className="grid gap-4 lg:grid-cols-2 2xl:grid-cols-3">
        {list.map((c) => (
          <article key={c.id} className="flex flex-col overflow-hidden rounded-[1.75rem] border border-ink/10 bg-white">
            {c.bannerUrl ? (
              <img src={`${apiBase}${c.bannerUrl}`} alt="" className="h-36 w-full object-cover" />
            ) : (
              <div className="flex h-24 items-center justify-center bg-shonar/90 text-white"><Megaphone className="h-8 w-8 opacity-70" aria-hidden="true" /></div>
            )}
            <div className="flex flex-1 flex-col p-5">
              <div className="flex items-start justify-between gap-2">
                <h3 className="text-lg font-bold leading-snug">{c.title}</h3>
                <span className={`pill shrink-0 text-xs ${STATUS_TONE[c.status]}`}>{c.status}</span>
              </div>
              <p className="text-sm text-ink/60">{c.courseTitle}{c.courseBuiltin ? ' · free course registration' : ''}</p>
              <p className="mt-2 break-all font-mono text-xs text-shonar">{pageUrl(c.slug)}</p>
              <p className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-sm text-ink/70">
                <span>{c.views} views</span>
                {!c.courseBuiltin && <span>{c.paid} paid{c.pending ? ` · ${c.pending} pending` : ''}</span>}
                {!c.courseBuiltin && <span>৳{(c.revenue ?? 0).toLocaleString('en-US')}</span>}
                {c.offerPrice !== null && <span className="font-semibold text-red-700">Offer ৳{c.offerPrice}{c.coursePrice ? ` (was ৳${c.coursePrice})` : ''}</span>}
              </p>
              <div className="mt-auto flex flex-wrap gap-2 pt-4">
                <button type="button" className="brand-button-primary px-4 py-2 text-sm" onClick={() => setOpenId(c.id)}>Edit</button>
                {c.status === 'live' && <a className="brand-button-secondary px-4 py-2 text-sm" href={pageUrl(c.slug)} target="_blank" rel="noreferrer"><ExternalLink className="h-4 w-4" aria-hidden="true" /> Open</a>}
                <button type="button" className="brand-button-secondary px-4 py-2 text-sm" onClick={() => navigator.clipboard.writeText(pageUrl(c.slug)).then(() => setNotice(`Link copied: ${pageUrl(c.slug)}`))}>Copy link</button>
                <button type="button" className="brand-button-secondary px-4 py-2 text-sm" onClick={() => setCopying(c)}><Copy className="h-4 w-4" aria-hidden="true" /> Copy campaign</button>
              </div>
            </div>
          </article>
        ))}
      </div>
      {!list.length && <p className="rounded-2xl bg-white p-8 text-center text-ink/60 ring-1 ring-ink/10">No campaigns yet.</p>}

      {creating && <NewCampaign onClose={() => setCreating(false)} onCreated={(c) => { setCreating(false); setOpenId(c.id); }} />}
      {copying && (
        <CopyCampaign
          source={copying}
          onClose={() => setCopying(null)}
          onCopied={(c) => { setCopying(null); setNotice(`“${c.title}” created as a draft copy — edit it and go live when ready.`); setOpenId(c.id); }}
        />
      )}
    </div>
  );
}

function NewCampaign({ onClose, onCreated }: { onClose: () => void; onCreated: (c: Campaign) => void }) {
  const { courses } = useCourses();
  const [courseId, setCourseId] = useState('');
  const [slug, setSlug] = useState('');
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const create = async () => {
    setBusy(true);
    setError('');
    try {
      const r = await staffApi<{ campaign: Campaign }>('/api/lms/admin/campaigns', { method: 'POST', body: { courseId: Number(courseId), slug, title } });
      onCreated(r.campaign);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not create');
      setBusy(false);
    }
  };
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-ink/50 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label="New campaign">
      <div className="w-full max-w-lg rounded-t-[1.75rem] bg-white p-6 shadow-2xl sm:rounded-[1.75rem]">
        <div className="mb-5 flex items-center justify-between"><h2 className="text-xl font-bold">New campaign</h2><button type="button" className="rounded-full p-2 hover:bg-mint" onClick={onClose} aria-label="Close"><X className="h-5 w-5" /></button></div>
        <div className="space-y-4">
          <Field label="Course">
            <select className="form-field" value={courseId} onChange={(e) => setCourseId(e.target.value)}>
              <option value="">Choose a course…</option>
              {courses.map((c) => <option key={c.id} value={c.id}>{c.title}{c.builtin ? ' (free course registration)' : ` — ৳${c.price}`}{c.status === 'draft' ? ' (draft)' : ''}</option>)}
            </select>
          </Field>
          <Field label="Campaign name (staff only)"><input className="form-field" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={150} placeholder="e.g. Winter offer 2027" /></Field>
          <Field label="Link name" hint={`Page address: ${window.location.origin}/#c/${slug || 'link-name'}`}>
            <input className="form-field font-mono" value={slug} onChange={(e) => setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-'))} maxLength={60} placeholder="winter-offer" />
          </Field>
          <p className="rounded-xl bg-cream p-3 text-sm text-ink/70">The page starts as a draft, filled in from the course. Edit the text, prices and sections, preview it, then set it live.</p>
          {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p>}
          <div className="flex justify-end gap-3">
            <button type="button" className="brand-button-secondary px-5" onClick={onClose}>Cancel</button>
            <button type="button" className="brand-button-green px-6" onClick={create} disabled={busy || !courseId || !slug}>{busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />} Create</button>
          </div>
        </div>
      </div>
    </div>
  );
}

/** New campaign from a CSV / Excel file: pick course + link name (or take them from the file). */
function CsvNewCampaign({ onClose, onCreated }: { onClose: () => void; onCreated: (c: Campaign) => void }) {
  const { courses } = useCourses();
  const [courseId, setCourseId] = useState('');
  const [slug, setSlug] = useState('');
  const query = [courseId && `course=${courseId}`, slug && `slug=${encodeURIComponent(slug)}`].filter(Boolean).join('&');
  return (
    <SheetUpload<CsvImport>
      title="New campaign from a CSV / Excel file"
      intro={<>{csvIntro}<p className="mt-1">Choose the course and link name first (or leave them to the file), then choose the file. The new campaign starts as a <strong>draft</strong>; anything the file leaves out is filled in from the course.</p></>}
      templateUrl={SAMPLE_CSV}
      importPath="/api/lms/admin/campaign-csv/import"
      query={query}
      options={
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Course" hint="Or leave “from the file” and put the course link name on the “course” line.">
            <select className="form-field" value={courseId} onChange={(e) => setCourseId(e.target.value)}>
              <option value="">From the file</option>
              {courses.map((x) => <option key={x.id} value={x.id}>{x.title}{x.builtin ? ' (free course)' : ` — ৳${x.price}`}</option>)}
            </select>
          </Field>
          <Field label="Link name" hint="Or leave empty to use the “link” line in the file.">
            <input className="form-field font-mono" value={slug} maxLength={60} onChange={(e) => setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-'))} placeholder="from the file" />
          </Field>
        </div>
      }
      renderPreview={(p) => <CsvPreview p={p} />}
      canImport={(p) => p.problems.length === 0}
      importLabel={() => 'Create draft campaign'}
      onImported={(p) => p.campaign && onCreated(p.campaign)}
      onClose={onClose}
    />
  );
}

/** Copy a campaign into a new draft with its own name, link and (optionally) another course. */
function CopyCampaign({ source, onClose, onCopied }: { source: Campaign; onClose: () => void; onCopied: (c: Campaign) => void }) {
  const { courses } = useCourses();
  const [title, setTitle] = useState(`${source.title} (copy)`);
  const [slug, setSlug] = useState(`${source.slug}-copy`.slice(0, 60));
  const [courseId, setCourseId] = useState(String(source.courseId));
  const [copyBanner, setCopyBanner] = useState(true);
  const [copyOffer, setCopyOffer] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const target = courses.find((x) => x.id === Number(courseId));
  const source7 = courses.find((x) => x.id === source.courseId);
  const modeChange = Boolean(target && source7 && target.builtin !== source7.builtin);

  const copy = async () => {
    setBusy(true);
    setError('');
    try {
      const r = await staffApi<{ campaign: Campaign }>(`/api/lms/admin/campaigns/${source.id}/duplicate`, {
        method: 'POST',
        body: { title, slug, courseId: Number(courseId), copyBanner, copyOffer },
      });
      onCopied(r.campaign);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not copy');
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-ink/50 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label="Copy campaign">
      <div className="w-full max-w-lg rounded-t-[1.75rem] bg-white p-6 shadow-2xl sm:rounded-[1.75rem]">
        <div className="mb-5 flex items-center justify-between">
          <h2 className="text-xl font-bold">Copy “{source.title}”</h2>
          <button type="button" className="rounded-full p-2 hover:bg-mint" onClick={onClose} aria-label="Close"><X className="h-5 w-5" /></button>
        </div>
        <div className="space-y-4">
          <Field label="New campaign name (staff only)"><input className="form-field" value={title} maxLength={150} onChange={(e) => setTitle(e.target.value)} autoFocus /></Field>
          <Field label="New link name" hint={`${window.location.origin}/#c/${slug || 'link-name'}`}>
            <input className="form-field font-mono" value={slug} maxLength={60} onChange={(e) => setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-'))} />
          </Field>
          <Field label="Course">
            <select className="form-field" value={courseId} onChange={(e) => setCourseId(e.target.value)}>
              {courses.map((x) => <option key={x.id} value={x.id}>{x.title}{x.builtin ? ' (free course)' : ` — ৳${x.price}`}{x.id === source.courseId ? ' · same as original' : ''}</option>)}
            </select>
          </Field>
          {modeChange && <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">The original is for a {source7?.builtin ? 'free-course registration' : 'paid course'} page. Check the text (fees, headline) in the copy before going live.</p>}
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="h-4 w-4 accent-[var(--brand-green)]" checked={copyBanner} onChange={(e) => setCopyBanner(e.target.checked)} disabled={!source.bannerUrl} /> Copy the banner image{source.bannerUrl ? '' : ' (none)'}</label>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="h-4 w-4 accent-[var(--brand-green)]" checked={copyOffer} onChange={(e) => setCopyOffer(e.target.checked)} disabled={source.offerPrice === null} /> Copy the offer price{source.offerPrice !== null ? ` (৳${source.offerPrice})` : ' (none)'}</label>
          <p className="rounded-xl bg-cream p-3 text-sm text-ink/70">All text, sections and FAQ are copied. The copy starts as a <strong>draft</strong>; start/end dates are not copied. Coupons limited to the original campaign are not added to the copy.</p>
          {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p>}
          <div className="flex justify-end gap-3">
            <button type="button" className="brand-button-secondary px-5" onClick={onClose}>Cancel</button>
            <button type="button" className="brand-button-green px-6" onClick={copy} disabled={busy || !slug || !title.trim()}>{busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />} Copy &amp; edit</button>
          </div>
        </div>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ editor

function Editor({ id, onClose, onNotice }: { id: number; onClose: () => void; onNotice: (s: string) => void }) {
  const { courses } = useCourses();
  const [copyOpen, setCopyOpen] = useState(false);
  const [csvOpen, setCsvOpen] = useState(false);
  const [c, setC] = useState<Campaign | null>(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [preview, setPreview] = useState<CampaignPayload | null>(null);

  const load = useCallback(async () => {
    setC((await staffApi<{ campaign: Campaign }>(`/api/lms/admin/campaigns/${id}`)).campaign);
    setDirty(false);
  }, [id]);

  useEffect(() => {
    load().catch((e) => setMsg({ ok: false, text: e.message }));
  }, [load]);

  const course = useMemo(() => courses.find((x) => x.id === c?.courseId), [courses, c?.courseId]);
  if (!c) return <div className="flex justify-center py-20"><Loader2 className="h-8 w-8 animate-spin text-shonar" aria-label="Loading" /></div>;
  const free = Boolean(course?.builtin);

  const set = (patch: Partial<Campaign>) => { setC({ ...c, ...patch }); setDirty(true); setMsg(null); };
  const setContent = (patch: Partial<CampaignContent>) => set({ content: { ...c.content, ...patch } });

  const save = async (extra: Partial<Campaign> = {}) => {
    setBusy(true);
    setMsg(null);
    try {
      const body = { ...c, ...extra };
      const r = await staffApi<{ campaign: Campaign }>(`/api/lms/admin/campaigns/${c.id}`, {
        method: 'PATCH',
        body: {
          slug: body.slug, title: body.title, courseId: body.courseId, status: body.status, content: body.content,
          offerPrice: body.offerPrice, offerEndsAt: body.offerEndsAt, startsAt: body.startsAt, endsAt: body.endsAt,
        },
      });
      setC(r.campaign);
      setDirty(false);
      setMsg({ ok: true, text: extra.status === 'live' ? 'Saved and live — the page is open to visitors.' : 'Saved.' });
      return true;
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : 'Could not save' });
      return false;
    } finally {
      setBusy(false);
    }
  };

  const openPreview = async () => {
    if (dirty && !(await save())) return;
    try {
      setPreview(await staffApi<CampaignPayload>(`/api/lms/admin/campaigns/${c.id}/preview`));
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : 'Preview failed' });
    }
  };

  const banner = async (file: File | null) => {
    if (!file) return;
    if (file.size > 3 * 1024 * 1024) return setMsg({ ok: false, text: 'The image is larger than 3 MB.' });
    setBusy(true);
    try {
      const r = await uploadFile<{ campaign: Campaign }>(`/api/lms/admin/campaigns/${c.id}/banner`, file);
      setC({ ...c, bannerUrl: r.campaign.bannerUrl });
      setMsg({ ok: true, text: 'Banner uploaded.' });
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : 'Upload failed' });
    } finally {
      setBusy(false);
    }
  };

  const action = async (kind: 'delete' | 'removeBanner') => {
    try {
      if (kind === 'delete') {
        if (!window.confirm(`Delete campaign “${c.title}”?`)) return;
        await staffApi(`/api/lms/admin/campaigns/${c.id}`, { method: 'DELETE' });
        onNotice('Campaign deleted.');
        onClose();
      } else {
        const r = await staffApi<{ campaign: Campaign }>(`/api/lms/admin/campaigns/${c.id}/banner`, { method: 'DELETE' });
        setC({ ...c, bannerUrl: r.campaign.bannerUrl });
      }
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : 'Action failed' });
    }
  };

  const sections = c.content.sections;
  const moveSection = (i: number, dir: number) => {
    const j = i + dir;
    if (j < 0 || j >= sections.length) return;
    const next = [...sections];
    [next[i], next[j]] = [next[j], next[i]];
    setContent({ sections: next });
  };

  return (
    <div className="space-y-6 pb-24">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <button type="button" className="brand-button-secondary px-4 py-2 text-sm" onClick={() => (!dirty || window.confirm('Leave without saving?')) && onClose()}>← All campaigns</button>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="brand-button-secondary px-4 py-2 text-sm" onClick={openPreview} disabled={busy}><Eye className="h-4 w-4" aria-hidden="true" /> Preview</button>
          <a className="brand-button-secondary px-4 py-2 text-sm" href={`${apiBase}/api/lms/admin/campaign-csv/${c.id}`} download><Download className="h-4 w-4" aria-hidden="true" /> Download as CSV</a>
          <button type="button" className="brand-button-secondary px-4 py-2 text-sm" onClick={() => (!dirty || window.confirm('You have unsaved changes; they will be replaced by the file. Continue?')) && setCsvOpen(true)}><FileSpreadsheet className="h-4 w-4" aria-hidden="true" /> Upload CSV</button>
          <button type="button" className="brand-button-secondary px-4 py-2 text-sm" onClick={() => (!dirty || window.confirm('You have unsaved changes. The copy is made from the last saved version. Continue?')) && setCopyOpen(true)}><Copy className="h-4 w-4" aria-hidden="true" /> Copy to new campaign</button>
          {c.slug !== 'free-computer' && <button type="button" className="brand-button-secondary px-4 py-2 text-sm text-red-700" onClick={() => action('delete')}><Trash2 className="h-4 w-4" aria-hidden="true" /> Delete</button>}
        </div>
      </div>

      {csvOpen && (
        <SheetUpload<CsvImport>
          title={`Fill “${c.title}” from a CSV / Excel file`}
          intro={<>{csvIntro}<p className="mt-1">Only the fields in the file change; a list in the file replaces that whole list. Tip: <strong>Download as CSV</strong>, edit in Excel, upload back.</p></>}
          templateUrl={SAMPLE_CSV}
          currentUrl={`/api/lms/admin/campaign-csv/${c.id}`}
          importPath={`/api/lms/admin/campaign-csv/${c.id}/import`}
          renderPreview={(p) => <CsvPreview p={p} />}
          canImport={(p) => p.fields.length > 0 || Object.keys(p.settings).length > 0}
          importLabel={() => 'Apply to this campaign'}
          onImported={(p) => {
            setCsvOpen(false);
            if (p.campaign) setC(p.campaign);
            setDirty(false);
            setMsg({ ok: true, text: `File applied${p.errors.length ? ` (${p.errors.length} line(s) skipped)` : ''}. Preview it before going live.` });
          }}
          onClose={() => setCsvOpen(false)}
        />
      )}

      <Card title="Basics">
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          <Field label="Campaign name (staff only)"><input className="form-field" value={c.title} maxLength={150} onChange={(e) => set({ title: e.target.value })} /></Field>
          <Field label="Link name" hint={pageUrl(c.slug)}>
            <input className="form-field font-mono" value={c.slug} maxLength={60} disabled={c.slug === 'free-computer'} onChange={(e) => set({ slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-') })} />
          </Field>
          <Field label="Course">
            <select className="form-field" value={c.courseId} disabled={c.slug === 'free-computer'} onChange={(e) => set({ courseId: Number(e.target.value) })}>
              {courses.map((x) => <option key={x.id} value={x.id}>{x.title}{x.builtin ? ' (free course)' : ` — ৳${x.price}`}</option>)}
            </select>
          </Field>
          <Field label="Status">
            <select className="form-field" value={c.status} onChange={(e) => set({ status: e.target.value as Campaign['status'] })}>
              <option value="draft">Draft (hidden)</option>
              <option value="live">Live (open to visitors)</option>
              <option value="ended">Ended (shows “offer ended”)</option>
            </select>
          </Field>
          <Field label="Starts (optional)" hint="Before this, buying is off."><input type="datetime-local" className="form-field" value={toLocal(c.startsAt)} onChange={(e) => set({ startsAt: fromLocal(e.target.value) })} /></Field>
          <Field label="Ends (optional)" hint="After this buying stops automatically."><input type="datetime-local" className="form-field" value={toLocal(c.endsAt)} onChange={(e) => set({ endsAt: fromLocal(e.target.value) })} /></Field>
        </div>
        {free && <p className="mt-4 rounded-xl bg-cream p-3 text-sm text-ink/70">Free computer course: the page keeps the free-course registration (admission ৳200 + optional certificate ৳100, seats from the current batch). While this campaign is not live, <span className="font-mono">/#free-computer</span> shows the original page.</p>}
        {course && !free && course.status !== 'published' && <p className="mt-4 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">The course is a draft. Publish it on the Courses page before going live.</p>}
      </Card>

      {!free && (
        <Card title="Price & offer">
          <div className="grid gap-4 md:grid-cols-3">
            <Field label="Regular course fee" hint="Set on the Courses page."><p className="form-field bg-cream">৳{course?.price ?? '—'}</p></Field>
            <Field label="Campaign offer price (৳)" hint="Empty = regular fee. Shown with the regular fee crossed out.">
              <input type="number" min={0} className="form-field" value={c.offerPrice ?? ''} onChange={(e) => set({ offerPrice: e.target.value === '' ? null : Number(e.target.value) })} />
            </Field>
            <Field label="Offer ends (optional)" hint="Shows a countdown; afterwards the regular fee applies.">
              <input type="datetime-local" className="form-field" value={toLocal(c.offerEndsAt)} onChange={(e) => set({ offerEndsAt: fromLocal(e.target.value) })} />
            </Field>
          </div>
          <p className="mt-3 text-sm text-ink/60">Coupons (extra % or ৳ off) are made on the Coupons page and can be limited to this campaign.</p>
        </Card>
      )}

      <Card title="Banner image">
        <div className="flex flex-wrap items-center gap-4">
          {c.bannerUrl ? <img src={`${apiBase}${c.bannerUrl}`} alt="Banner" className="h-28 rounded-xl object-cover ring-1 ring-ink/10" /> : <span className="text-sm text-ink/60">No banner (optional). Shown next to the headline.</span>}
          <label className="brand-button-secondary cursor-pointer px-4 py-2 text-sm">
            <ImagePlus className="h-4 w-4" aria-hidden="true" /> {c.bannerUrl ? 'Replace' : 'Upload'} image
            <input type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(e) => banner(e.target.files?.[0] ?? null)} />
          </label>
          {c.bannerUrl && <button type="button" className="brand-button-secondary px-4 py-2 text-sm" onClick={() => action('removeBanner')}>Remove</button>}
          <span className="text-xs text-ink/50">JPG, PNG or WebP, up to 3 MB. Wide images (e.g. 1200×800) look best.</span>
        </div>
      </Card>

      <Card title="Sections — turn on/off and reorder">
        <ol className="space-y-2">
          {sections.map((s, i) => (
            <li key={s.id} className={`flex items-center gap-3 rounded-xl p-3 ring-1 ${s.on ? 'ring-shonar/40' : 'bg-cream ring-ink/10'}`}>
              <button type="button" className="rounded-lg p-1.5 hover:bg-mint" onClick={() => setContent({ sections: sections.map((x, j) => (j === i ? { ...x, on: !x.on } : x)) })} aria-label={s.on ? 'Hide section' : 'Show section'}>
                {s.on ? <Eye className="h-5 w-5 text-shonar" /> : <EyeOff className="h-5 w-5 text-ink/40" />}
              </button>
              <span className={`flex-1 ${s.on ? 'font-semibold' : 'text-ink/50'}`}>{SECTION_LABEL[s.id]}</span>
              <button type="button" className="rounded-lg p-1.5 hover:bg-mint disabled:opacity-30" onClick={() => moveSection(i, -1)} disabled={i === 0} aria-label="Move up"><ArrowUp className="h-4 w-4" /></button>
              <button type="button" className="rounded-lg p-1.5 hover:bg-mint disabled:opacity-30" onClick={() => moveSection(i, 1)} disabled={i === sections.length - 1} aria-label="Move down"><ArrowDown className="h-4 w-4" /></button>
            </li>
          ))}
        </ol>
      </Card>

      <Card title="Top banner text">
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Badge (small label)"><input className="form-field font-bangla" value={c.content.badge} maxLength={60} onChange={(e) => setContent({ badge: e.target.value })} placeholder="ভর্তি চলছে!" /></Field>
          <Field label="Button text"><input className="form-field font-bangla" value={c.content.ctaText} maxLength={40} onChange={(e) => setContent({ ctaText: e.target.value })} placeholder="এখনই ভর্তি হন" /></Field>
          <Field label="Headline"><input className="form-field font-bangla" value={c.content.headline} maxLength={150} onChange={(e) => setContent({ headline: e.target.value })} /></Field>
          <Field label="Sub-headline"><input className="form-field font-bangla" value={c.content.subheadline} maxLength={300} onChange={(e) => setContent({ subheadline: e.target.value })} /></Field>
          <div className="md:col-span-2"><Field label="Intro paragraph"><textarea className="form-field font-bangla" rows={3} value={c.content.intro} maxLength={1500} onChange={(e) => setContent({ intro: e.target.value })} /></Field></div>
        </div>
      </Card>

      <Card title="What you will learn">
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Title"><input className="form-field font-bangla" value={c.content.curriculumTitle} maxLength={150} onChange={(e) => setContent({ curriculumTitle: e.target.value })} /></Field>
          <Field label="List">
            <select className="form-field" value={c.content.curriculumMode} onChange={(e) => setContent({ curriculumMode: e.target.value as 'course' | 'custom' })}>
              <option value="course">The course’s days (automatic)</option>
              <option value="custom">My own list</option>
            </select>
          </Field>
          {c.content.curriculumMode === 'custom' && <div className="md:col-span-2"><ListArea label="Items — one per line" value={c.content.curriculum} onChange={(v) => setContent({ curriculum: v })} /></div>}
        </div>
      </Card>

      <Card title="Highlights / benefits">
        <Field label="Title"><input className="form-field font-bangla" value={c.content.highlightsTitle} maxLength={150} onChange={(e) => setContent({ highlightsTitle: e.target.value })} /></Field>
        <Pairs
          items={c.content.highlights.map((h) => [h.title, h.text])}
          labels={['Title', 'Text']}
          onChange={(v) => setContent({ highlights: v.map(([title, text]) => ({ title, text })) })}
          addLabel="Add highlight"
        />
      </Card>

      <Card title="Dark info block">
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Small label"><input className="form-field" value={c.content.info.eyebrow} maxLength={60} onChange={(e) => setContent({ info: { ...c.content.info, eyebrow: e.target.value } })} /></Field>
          <Field label="Title"><input className="form-field font-bangla" value={c.content.info.title} maxLength={150} onChange={(e) => setContent({ info: { ...c.content.info, title: e.target.value } })} /></Field>
          <div className="md:col-span-2"><Field label="Text"><textarea className="form-field font-bangla" rows={3} value={c.content.info.text} maxLength={1500} onChange={(e) => setContent({ info: { ...c.content.info, text: e.target.value } })} /></Field></div>
          <ListArea label="Tick list — one per line" value={c.content.info.bullets} onChange={(v) => setContent({ info: { ...c.content.info, bullets: v } })} />
          <ListArea label="Cards — one per line" value={c.content.info.cards} onChange={(v) => setContent({ info: { ...c.content.info, cards: v } })} />
        </div>
      </Card>

      <Card title="Who it is for">
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Title"><input className="form-field font-bangla" value={c.content.audienceTitle} maxLength={150} onChange={(e) => setContent({ audienceTitle: e.target.value })} /></Field>
          <ListArea label="Items — one per line" value={c.content.audience} onChange={(v) => setContent({ audience: v })} />
        </div>
      </Card>

      <Card title="Price section text">
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Title"><input className="form-field font-bangla" value={c.content.pricingTitle} maxLength={150} onChange={(e) => setContent({ pricingTitle: e.target.value })} /></Field>
          <Field label="Note under the price"><textarea className="form-field font-bangla" rows={3} value={c.content.pricingNote} maxLength={800} onChange={(e) => setContent({ pricingNote: e.target.value })} /></Field>
        </div>
      </Card>

      <Card title="FAQ">
        <Pairs items={c.content.faq.map((f) => [f.q, f.a])} labels={['Question', 'Answer']} onChange={(v) => setContent({ faq: v.map(([q, a]) => ({ q, a })) })} addLabel="Add question" />
      </Card>

      <Card title="Contact & footer">
        <div className="grid gap-4 md:grid-cols-3">
          <Field label="Phone"><input className="form-field" value={c.content.phone} maxLength={20} onChange={(e) => setContent({ phone: e.target.value })} /></Field>
          <Field label="Address"><input className="form-field font-bangla" value={c.content.address} maxLength={250} onChange={(e) => setContent({ address: e.target.value })} /></Field>
          <Field label="Footer text"><input className="form-field font-bangla" value={c.content.footerText} maxLength={200} onChange={(e) => setContent({ footerText: e.target.value })} /></Field>
        </div>
      </Card>

      <div className="fixed inset-x-0 bottom-0 z-30 border-t border-ink/10 bg-white/95 backdrop-blur lg:left-72">
        <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6 lg:px-10">
          <span className="text-sm">
            {msg ? <span className={msg.ok ? 'text-shonar' : 'text-red-700'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</span> : dirty ? 'Unsaved changes' : `Saved · ${fmtDateTime(c.updatedAt)}`}
          </span>
          <span className="flex gap-2">
            {c.status !== 'live' && <button type="button" className="brand-button-secondary px-5 py-2.5" onClick={() => save({ status: 'live' })} disabled={busy}>Save &amp; go live</button>}
            <button type="button" className="brand-button-green px-6 py-2.5" onClick={() => save()} disabled={busy || !dirty}>{busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Save className="h-4 w-4" aria-hidden="true" />} Save</button>
          </span>
        </div>
      </div>

      {copyOpen && (
        <CopyCampaign
          source={c}
          onClose={() => setCopyOpen(false)}
          onCopied={(n) => { setCopyOpen(false); onNotice(`“${n.title}” created as a draft copy.`); onClose(); }}
        />
      )}

      {preview && (
        <div className="fixed inset-0 z-[60] flex flex-col bg-ink/60" role="dialog" aria-modal="true" aria-label="Preview">
          <div className="flex items-center justify-between bg-ink px-4 py-2 text-white">
            <span className="text-sm">Preview — {c.title} ({c.status}). Buying is disabled here.</span>
            <button type="button" className="rounded-full p-2 hover:bg-white/10" onClick={() => setPreview(null)} aria-label="Close preview"><X className="h-5 w-5" /></button>
          </div>
          <div className="flex-1 overflow-y-auto bg-cream"><CampaignPage data={preview} preview /></div>
        </div>
      )}
    </div>
  );
}

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-4 rounded-[1.75rem] border border-ink/10 bg-white p-5 sm:p-6">
      <h2 className="text-lg font-bold">{title}</h2>
      {children}
    </section>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-semibold">{label}</span>
      {children}
      {hint && <span className="mt-1 block break-all text-xs text-ink/55">{hint}</span>}
    </label>
  );
}

function ListArea({ label, value, onChange }: { label: string; value: string[]; onChange: (v: string[]) => void }) {
  const [text, setText] = useState(lines(value));
  return (
    <Field label={label}>
      <textarea className="form-field font-bangla" rows={4} value={text} onChange={(e) => { setText(e.target.value); onChange(toLines(e.target.value)); }} />
    </Field>
  );
}

function Pairs({ items, labels, onChange, addLabel }: { items: [string, string][]; labels: [string, string]; onChange: (v: [string, string][]) => void; addLabel: string }) {
  return (
    <div className="space-y-2">
      {items.map(([a, b], i) => (
        <div key={i} className="flex flex-col gap-2 rounded-xl bg-cream/60 p-3 md:flex-row md:items-start">
          <input className="form-field font-bangla md:w-1/3" value={a} placeholder={labels[0]} aria-label={labels[0]} onChange={(e) => onChange(items.map((x, j) => (j === i ? [e.target.value, x[1]] : x)))} />
          <textarea className="form-field font-bangla flex-1" rows={2} value={b} placeholder={labels[1]} aria-label={labels[1]} onChange={(e) => onChange(items.map((x, j) => (j === i ? [x[0], e.target.value] : x)))} />
          <button type="button" className="self-center rounded-lg p-2 text-ink/50 hover:bg-red-50 hover:text-red-700" onClick={() => onChange(items.filter((_, j) => j !== i))} aria-label="Remove"><Trash2 className="h-4 w-4" /></button>
        </div>
      ))}
      <button type="button" className="text-sm font-semibold text-shonar hover:underline" onClick={() => onChange([...items, ['', '']])}>+ {addLabel}</button>
    </div>
  );
}
