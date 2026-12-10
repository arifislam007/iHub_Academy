import { useRef, useState, type FormEvent } from 'react';
import { Download, Eye, EyeOff, FileText, Loader2, Presentation, RotateCcw, Trash2, Upload } from 'lucide-react';
import { apiBase } from '../../app/lib/freeCourse';
import { fmtDateTime, fmtSize, staffApi, uploadFile } from '../api';

export type StaffResource = {
  id: number;
  title: string;
  fileName: string;
  size: number;
  ext: string;
  audience: 'students' | 'staff';
  uploadedBy: string | null;
  createdAt: string;
};

export type SlidesSource = { type: 'original' } | { type: 'uploaded'; by: string | null; at: string };

const ACCEPT = '.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.jpg,.jpeg,.png,.zip,.txt';
const MAX_FILE_MB = 50;
const MAX_PDF_MB = 60;

function ProgressLine({ pct, label }: { pct: number; label: string }) {
  return (
    <div>
      <div className="mb-1 flex justify-between text-xs text-ink/60"><span>{label}</span><span>{pct}%</span></div>
      <div className="h-2 overflow-hidden rounded-full bg-ink/10"><div className="h-full rounded-full bg-shonar transition-all" style={{ width: `${pct}%` }} /></div>
    </div>
  );
}

export function MaterialUploads({ moduleId, day, slides, slidesSource, resources, onChanged, builtin = true }: {
  builtin?: boolean;
  moduleId: number;
  day: number;
  slides: number;
  slidesSource: SlidesSource;
  resources: StaffResource[];
  onChanged: () => void;
}) {
  return (
    <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)] xl:items-start">
      <SlidesCard moduleId={moduleId} day={day} slides={slides} source={slidesSource} onChanged={onChanged} builtin={builtin} />
      <ResourcesCard moduleId={moduleId} resources={resources} onChanged={onChanged} />
    </div>
  );
}

function SlidesCard({ moduleId, day, slides, source, onChanged, builtin }: { moduleId: number; day: number; slides: number; source: SlidesSource; onChanged: () => void; builtin: boolean }) {
  const [file, setFile] = useState<File | null>(null);
  const [pct, setPct] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const upload = async (e: FormEvent) => {
    e.preventDefault();
    if (!file) return;
    if (file.size > MAX_PDF_MB * 1024 * 1024) {
      setMsg({ ok: false, text: `The PDF is larger than ${MAX_PDF_MB} MB.` });
      return;
    }
    if (!window.confirm(`Replace the Day ${day} slides for ALL batches with "${file.name}"? Students will see the new slides immediately.`)) return;
    setBusy(true);
    setMsg(null);
    setPct(0);
    try {
      const r = await uploadFile<{ slides: number }>(`/api/lms/admin/materials/${moduleId}/slides`, file, setPct);
      setMsg({ ok: true, text: `Done: ${r.slides} slides are now live for Day ${day}.` });
      setFile(null);
      if (input.current) input.current.value = '';
      onChanged();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Upload failed' });
    } finally {
      setBusy(false);
      setPct(null);
    }
  };

  const restore = async () => {
    if (!window.confirm(builtin ? `Go back to the original Day ${day} slides? The uploaded slides will be deleted.` : `Remove the Day ${day} slides?`)) return;
    setBusy(true);
    setMsg(null);
    try {
      const r = await staffApi<{ slides: number }>(`/api/lms/admin/materials/${moduleId}/slides`, { method: 'DELETE' });
      setMsg({ ok: true, text: builtin ? `Original slides restored (${r.slides} slides).` : 'Slides removed.' });
      onChanged();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Failed' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="rounded-[1.75rem] border border-ink/10 bg-white p-6">
      <h3 className="flex items-center gap-2 text-lg font-bold"><Presentation className="h-5 w-5 text-shonar" aria-hidden="true" /> Slides</h3>
      <div className="mt-4 rounded-2xl bg-mint/60 p-4 text-sm">
        <p className="font-semibold">{source.type === 'uploaded' ? `${slides} slides · uploaded version` : builtin ? `${slides} slides · original course slides` : 'No slides yet'}</p>
        {source.type === 'uploaded' && <p className="mt-0.5 text-ink/70">Uploaded by {source.by || 'staff'} · {fmtDateTime(source.at)}</p>}
      </div>

      <form onSubmit={upload} className="mt-5 space-y-3">
        <label className="block text-sm font-semibold" htmlFor={`slides-pdf-${moduleId}`}>{slides ? 'Replace with a new presentation (PDF)' : 'Upload the presentation (PDF)'}</label>
        <input
          ref={input}
          id={`slides-pdf-${moduleId}`}
          type="file"
          accept=".pdf,application/pdf"
          className="block w-full rounded-xl border border-dashed border-ink/25 bg-cream p-3 text-sm file:mr-3 file:rounded-full file:border-0 file:bg-shonar file:px-4 file:py-2 file:font-semibold file:text-white"
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          disabled={busy}
        />
        <p className="text-xs text-ink/60">
          In PowerPoint: <strong>File → Save As → PDF</strong>, then upload that PDF here (up to {MAX_PDF_MB} MB). Every page becomes one slide. This changes the slides for all batches.
        </p>
        {pct !== null && <ProgressLine pct={pct} label={pct < 100 ? 'Uploading…' : 'Converting pages to slides…'} />}
        <div className="flex flex-wrap gap-2">
          <button type="submit" className="brand-button-green px-5 py-2.5 text-sm" disabled={busy || !file}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Upload className="h-4 w-4" aria-hidden="true" />}
            {slides ? 'Upload & replace slides' : 'Upload slides'}
          </button>
          {source.type === 'uploaded' && (
            <button type="button" className="brand-button-secondary px-5 py-2.5 text-sm" onClick={restore} disabled={busy}>
              {builtin ? <RotateCcw className="h-4 w-4" aria-hidden="true" /> : <Trash2 className="h-4 w-4" aria-hidden="true" />} {builtin ? 'Restore original slides' : 'Remove slides'}
            </button>
          )}
        </div>
      </form>
      {msg && <p role="status" className={`mt-4 rounded-xl p-3 text-sm ${msg.ok ? 'bg-mint text-ink' : 'bg-red-50 text-red-800'}`}>{msg.text}</p>}
    </section>
  );
}

function ResourcesCard({ moduleId, resources, onChanged }: { moduleId: number; resources: StaffResource[]; onChanged: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [title, setTitle] = useState('');
  const [audience, setAudience] = useState<'students' | 'staff'>('students');
  const [pct, setPct] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const upload = async (e: FormEvent) => {
    e.preventDefault();
    if (!file) return;
    if (file.size > MAX_FILE_MB * 1024 * 1024) {
      setMsg({ ok: false, text: `The file is larger than ${MAX_FILE_MB} MB.` });
      return;
    }
    setBusy(true);
    setMsg(null);
    setPct(0);
    try {
      const q = new URLSearchParams({ title: title.trim(), audience });
      await uploadFile(`/api/lms/admin/materials/${moduleId}/resources?${q}`, file, setPct);
      setMsg({ ok: true, text: `“${title.trim() || file.name}” uploaded${audience === 'students' ? ' — students can download it now' : ' (trainers only)'}.` });
      setFile(null);
      setTitle('');
      if (input.current) input.current.value = '';
      onChanged();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Upload failed' });
    } finally {
      setBusy(false);
      setPct(null);
    }
  };

  const act = async (fn: () => Promise<unknown>, ok: string) => {
    setBusy(true);
    setMsg(null);
    try {
      await fn();
      setMsg({ ok: true, text: ok });
      onChanged();
    } catch (err) {
      setMsg({ ok: false, text: err instanceof Error ? err.message : 'Failed' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="rounded-[1.75rem] border border-ink/10 bg-white p-6">
      <h3 className="flex items-center gap-2 text-lg font-bold"><FileText className="h-5 w-5 text-shonar" aria-hidden="true" /> Class files</h3>
      <p className="mt-1 text-sm text-ink/60">Handouts, worksheets, practice files or an answer key for this day.</p>

      <form onSubmit={upload} className="mt-5 grid gap-3 rounded-2xl bg-cream p-4 md:grid-cols-2">
        <div className="md:col-span-2">
          <label className="mb-1.5 block text-sm font-semibold" htmlFor={`res-file-${moduleId}`}>File</label>
          <input
            ref={input}
            id={`res-file-${moduleId}`}
            type="file"
            accept={ACCEPT}
            className="block w-full rounded-xl border border-dashed border-ink/25 bg-white p-3 text-sm file:mr-3 file:rounded-full file:border-0 file:bg-shonar file:px-4 file:py-2 file:font-semibold file:text-white"
            onChange={(e) => {
              const f = e.target.files?.[0] ?? null;
              setFile(f);
              if (f && !title) setTitle(f.name.replace(/\.[^.]+$/, ''));
            }}
            disabled={busy}
          />
          <p className="mt-1 text-xs text-ink/60">PDF, Word, Excel, PowerPoint, JPG/PNG, ZIP or TXT · up to {MAX_FILE_MB} MB</p>
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-semibold" htmlFor={`res-title-${moduleId}`}>Title shown to students</label>
          <input id={`res-title-${moduleId}`} className="form-field py-2.5 font-bangla" value={title} maxLength={150} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. টাস্ক শিট (প্রিন্ট)" disabled={busy} />
        </div>
        <div>
          <label className="mb-1.5 block text-sm font-semibold" htmlFor={`res-aud-${moduleId}`}>Who can see it</label>
          <select id={`res-aud-${moduleId}`} className="form-field py-2.5" value={audience} onChange={(e) => setAudience(e.target.value as 'students' | 'staff')} disabled={busy}>
            <option value="students">Students can download</option>
            <option value="staff">Trainers & admins only</option>
          </select>
        </div>
        {pct !== null && <div className="md:col-span-2"><ProgressLine pct={pct} label={pct < 100 ? 'Uploading…' : 'Saving…'} /></div>}
        <div className="md:col-span-2">
          <button type="submit" className="brand-button-green px-5 py-2.5 text-sm" disabled={busy || !file}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Upload className="h-4 w-4" aria-hidden="true" />}
            Upload file
          </button>
        </div>
      </form>
      {msg && <p role="status" className={`mt-4 rounded-xl p-3 text-sm ${msg.ok ? 'bg-mint text-ink' : 'bg-red-50 text-red-800'}`}>{msg.text}</p>}

      <ul className="mt-5 divide-y divide-ink/5">
        {resources.map((r) => (
          <li key={r.id} className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 items-center gap-3">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-mint text-xs font-bold uppercase text-shonar">{r.ext}</span>
              <div className="min-w-0">
                <p className="font-bangla truncate font-semibold">{r.title}</p>
                <p className="truncate text-xs text-ink/60">{r.fileName} · {fmtSize(r.size)} · {r.uploadedBy || 'staff'} · {fmtDateTime(r.createdAt)}</p>
              </div>
            </div>
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <button
                type="button"
                className={`pill ${r.audience === 'students' ? 'bg-mint text-shonar' : 'bg-ink/10 text-ink'}`}
                title="Click to change who can see it"
                disabled={busy}
                onClick={() => act(
                  () => staffApi(`/api/lms/admin/resources/${r.id}`, { method: 'PATCH', body: { audience: r.audience === 'students' ? 'staff' : 'students' } }),
                  r.audience === 'students' ? `“${r.title}” is now trainers-only.` : `Students can now download “${r.title}”.`
                )}
              >
                {r.audience === 'students' ? <Eye className="h-3.5 w-3.5" aria-hidden="true" /> : <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />}
                {r.audience === 'students' ? 'Students' : 'Trainers only'}
              </button>
              <a className="brand-button-secondary px-3 py-1.5 text-xs" href={`${apiBase}/api/lms/admin/resources/${r.id}`}>
                <Download className="h-3.5 w-3.5" aria-hidden="true" /> Download
              </a>
              <button
                type="button"
                className="brand-button-secondary px-3 py-1.5 text-xs hover:border-red-300 hover:text-red-700"
                disabled={busy}
                onClick={() => window.confirm(`Delete “${r.title}”? Students will no longer see it.`) && act(() => staffApi(`/api/lms/admin/resources/${r.id}`, { method: 'DELETE' }), `“${r.title}” deleted.`)}
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" /> Delete
              </button>
            </div>
          </li>
        ))}
        {!resources.length && <li className="py-6 text-center text-sm text-ink/50">No files uploaded for this day yet.</li>}
      </ul>
    </section>
  );
}
