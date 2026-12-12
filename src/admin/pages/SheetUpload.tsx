import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Download, FileSpreadsheet, Loader2, Upload, X } from 'lucide-react';
import { apiBase } from '../../app/lib/freeCourse';
import { uploadFile } from '../api';

export type SheetError = { row: number; error: string; text?: string };

/**
 * Upload a spreadsheet in two steps: check it (preview, nothing saved) and then import.
 * `importPath` gets ?preview=1 for the check; `query` adds options such as mode=replace.
 */
export function SheetUpload<T extends { errors: SheetError[] }>({
  title,
  intro,
  templateUrl,
  currentUrl,
  importPath,
  query = '',
  options,
  renderPreview,
  canImport,
  importLabel,
  confirmText,
  onImported,
  onClose,
}: {
  title: string;
  intro: ReactNode;
  templateUrl: string;
  currentUrl?: string;
  importPath: string;
  query?: string;
  options?: ReactNode;
  renderPreview: (data: T) => ReactNode;
  canImport: (data: T) => boolean;
  importLabel: (data: T) => string;
  confirmText?: (data: T) => string | null;
  onImported: (data: T) => void;
  onClose: () => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<T | null>(null);
  const [busy, setBusy] = useState(false);
  const [pct, setPct] = useState<number | null>(null);
  const [error, setError] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const sep = (q: string) => (q ? `&${q}` : '');

  const latest = useRef(0); // only the newest check may show its result

  const check = async (f = file) => {
    if (!f) return;
    const ticket = ++latest.current;
    setBusy(true);
    setError('');
    setPreview(null);
    try {
      const result = await uploadFile<T>(`${importPath}?preview=1${sep(query)}`, f, setPct);
      if (ticket === latest.current) setPreview(result);
    } catch (e) {
      if (ticket === latest.current) setError(e instanceof Error ? e.message : 'Could not read the file');
    } finally {
      if (ticket !== latest.current) return;
      setBusy(false);
      setPct(null);
    }
  };

  // Options above the file (e.g. course, link name) changed: check the chosen file again
  // (waits until typing pauses)
  useEffect(() => {
    if (!file) return;
    const t = window.setTimeout(() => check(file), 450);
    return () => window.clearTimeout(t);
  }, [query]); // eslint-disable-line react-hooks/exhaustive-deps

  const doImport = async () => {
    if (!file || !preview) return;
    const warn = confirmText?.(preview);
    if (warn && !window.confirm(warn)) return;
    setBusy(true);
    setError('');
    try {
      const out = await uploadFile<T>(`${importPath}?x=1${sep(query)}`, file, setPct);
      onImported(out);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Import failed');
    } finally {
      setBusy(false);
      setPct(null);
    }
  };

  return (
    <section className="space-y-4 rounded-[1.5rem] border-2 border-shonar/40 bg-white p-5 font-sans">
      <div className="flex items-start justify-between gap-3">
        <h3 className="flex items-center gap-2 font-bold"><FileSpreadsheet className="h-5 w-5 text-shonar" aria-hidden="true" /> {title}</h3>
        <button type="button" className="rounded-full p-1.5 hover:bg-mint" onClick={onClose} aria-label="Close upload"><X className="h-5 w-5" /></button>
      </div>
      <div className="text-sm text-ink/70">{intro}</div>
      <div className="flex flex-wrap gap-2">
        <a className="brand-button-secondary px-4 py-2 text-sm" href={`${apiBase}${templateUrl}`} download>
          <Download className="h-4 w-4" aria-hidden="true" /> Download template
        </a>
        {currentUrl && (
          <a className="brand-button-secondary px-4 py-2 text-sm" href={`${apiBase}${currentUrl}`} download>
            <Download className="h-4 w-4" aria-hidden="true" /> Download what this day has now
          </a>
        )}
      </div>

      {options}

      <div>
        <label className="mb-1.5 block text-sm font-semibold" htmlFor={`sheet-${importPath}`}>File (.xlsx or .csv, up to 5 MB)</label>
        <input
          ref={input}
          id={`sheet-${importPath}`}
          type="file"
          accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
          className="block w-full rounded-xl border border-dashed border-ink/25 bg-cream p-3 text-sm file:mr-3 file:rounded-full file:border-0 file:bg-shonar file:px-4 file:py-2 file:font-semibold file:text-white"
          onChange={(e) => {
            const f = e.target.files?.[0] ?? null;
            setFile(f);
            setPreview(null);
            if (f) check(f);
          }}
          disabled={busy}
        />
      </div>

      {busy && (
        <p className="flex items-center gap-2 text-sm text-ink/60">
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> {pct !== null && pct < 100 ? `Uploading ${pct}%…` : 'Reading the file…'}
        </p>
      )}
      {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p>}

      {preview && (
        <div className="space-y-3">
          {renderPreview(preview)}
          {preview.errors.length > 0 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm">
              <p className="flex items-center gap-2 font-semibold text-amber-900">
                <AlertTriangle className="h-4 w-4" aria-hidden="true" /> {preview.errors.length} row{preview.errors.length === 1 ? '' : 's'} will be skipped — fix them in the file and choose it again
              </p>
              <ul className="mt-2 max-h-48 space-y-1 overflow-y-auto">
                {preview.errors.map((e, i) => (
                  <li key={i}><span className="font-semibold">Row {e.row}:</span> {e.error}{e.text ? <span className="font-bangla text-ink/60"> — “{e.text}”</span> : null}</li>
                ))}
              </ul>
            </div>
          )}
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className="brand-button-secondary px-5" onClick={() => { setFile(null); setPreview(null); if (input.current) input.current.value = ''; }} disabled={busy}>Choose another file</button>
            <button type="button" className="brand-button-green px-6" onClick={doImport} disabled={busy || !canImport(preview)}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Upload className="h-4 w-4" aria-hidden="true" />} {importLabel(preview)}
            </button>
          </div>
        </div>
      )}
      {!preview && !busy && !error && (
        <p className="flex items-center gap-2 text-xs text-ink/55"><CheckCircle2 className="h-4 w-4" aria-hidden="true" /> Nothing is saved until you check the preview and press Import.</p>
      )}
    </section>
  );
}
