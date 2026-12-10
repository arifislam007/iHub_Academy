import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { CheckCircle2, Circle, Download, FileSpreadsheet, Loader2, Lock, Pencil, Plus, Trash2, X } from 'lucide-react';
import { apiBase } from '../../app/lib/freeCourse';
import { SheetUpload, type SheetError } from './SheetUpload';
import { staffApi } from '../api';
import type { QuizKind } from '../courses';

type Question = { id: number; prompt: string; options: string[]; correct: number; difficulty: 'easy' | 'medium' | 'hard'; code: string };

type Bank = {
  editable: boolean;
  quiz: { kind: QuizKind; questions: number; minutes: number; poolSize: number };
  questions: Question[];
};

type ImportResult = {
  errors: SheetError[];
  questions: number;
  byDay: Record<string, number>;
  sample: { day: number; prompt: string; options: string[]; correct: number; difficulty: string }[];
  mode: 'add' | 'replace';
  imported?: number;
  retired?: number;
};

type Draft = { prompt: string; options: string[]; correct: number; difficulty: Question['difficulty'] };

const blank = (): Draft => ({ prompt: '', options: ['', '', '', ''], correct: 0, difficulty: 'easy' });

const LEVELS: { id: Question['difficulty']; label: string; tone: string }[] = [
  { id: 'easy', label: 'Easy', tone: 'bg-mint text-shonar' },
  { id: 'medium', label: 'Medium', tone: 'bg-sunrise/30 text-ink' },
  { id: 'hard', label: 'Hard', tone: 'bg-red-50 text-red-800' },
];

/** MCQ question bank for one day. A day's quiz picks its questions at random from here. */
export function QuestionBank({ moduleId, day, onChanged }: { moduleId: number; day: number; onChanged?: () => void }) {
  const [bank, setBank] = useState<Bank | null>(null);
  const [editing, setEditing] = useState<{ id: number | null; draft: Draft } | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [mode, setMode] = useState<'add' | 'replace'>('add');

  const load = useCallback(async () => {
    try {
      setBank(await staffApi<Bank>(`/api/lms/admin/materials/${moduleId}/questions`));
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load');
    }
  }, [moduleId]);

  useEffect(() => {
    setBank(null);
    setEditing(null);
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
      onChanged?.();
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Action failed');
      return false;
    } finally {
      setBusy(false);
    }
  };

  const save = async (e: FormEvent, addAnother = false) => {
    e.preventDefault();
    if (!editing) return;
    const d = editing.draft;
    const options = d.options.map((o) => o.trim());
    // Drop empty trailing options (keeps at least 2) and keep the right answer pointing at the same text
    const keep = options.map((o, i) => ({ o, i })).filter((x) => x.o || x.i < 2);
    const correct = keep.findIndex((x) => x.i === d.correct);
    const body = { prompt: d.prompt, options: keep.map((x) => x.o), correct, difficulty: d.difficulty };
    const ok = await run(
      () =>
        editing.id
          ? staffApi(`/api/lms/admin/questions/${editing.id}`, { method: 'PATCH', body })
          : staffApi(`/api/lms/admin/materials/${moduleId}/questions`, { method: 'POST', body }),
      editing.id ? 'Question saved.' : 'Question added.'
    );
    if (ok) setEditing(addAnother ? { id: null, draft: { ...blank(), difficulty: d.difficulty } } : null);
  };

  const remove = (q: Question) => {
    if (!window.confirm(`Remove this question from the bank?\n\n${q.prompt}\n\nStudents who already answered it keep their results.`)) return;
    run(() => staffApi(`/api/lms/admin/questions/${q.id}`, { method: 'DELETE' }), 'Question removed.');
  };

  if (!bank) {
    return error ? <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p> : <div className="flex justify-center py-12"><Loader2 className="h-8 w-8 animate-spin text-shonar" aria-label="Loading" /></div>;
  }

  const { quiz } = bank;
  const counts = Object.fromEntries(LEVELS.map((l) => [l.id, bank.questions.filter((q) => q.difficulty === l.id).length]));
  const short = quiz.kind !== 'none' && quiz.poolSize < quiz.questions;

  return (
    <div className="space-y-5 font-sans">
      <div className="flex flex-col gap-3 rounded-[1.5rem] border border-ink/10 bg-white p-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="font-bold">
            {quiz.kind === 'none'
              ? `Day ${day} has no quiz`
              : `${quiz.kind === 'final' ? 'Final exam' : 'Daily quiz'}: each student gets ${quiz.questions} questions · ${quiz.minutes} min`}
          </p>
          <p className="mt-1 text-sm text-ink/60">
            {bank.questions.length} question{bank.questions.length === 1 ? '' : 's'} for this day
            {bank.questions.length > 0 && ` (${LEVELS.map((l) => `${counts[l.id]} ${l.label.toLowerCase()}`).join(', ')})`}
            {quiz.kind === 'final' && ` · ${quiz.poolSize} in the whole course (the final exam draws from every day)`}
          </p>
          {quiz.kind === 'none' && <p className="mt-1 text-sm text-ink/60">You can still prepare questions here; the final exam uses them. Turn on a quiz for this day in Courses.</p>}
          {short && <p className="mt-1 text-sm font-semibold text-red-700">Only {quiz.poolSize} question{quiz.poolSize === 1 ? '' : 's'} available — students will get fewer than {quiz.questions}. Add more.</p>}
        </div>
        {bank.editable ? (
          <div className="flex shrink-0 flex-wrap gap-2">
            <button type="button" className="brand-button-secondary px-4 py-2.5" onClick={() => { setUploading(true); setEditing(null); }} disabled={busy}>
              <FileSpreadsheet className="h-4 w-4" aria-hidden="true" /> Upload from Excel
            </button>
            <button type="button" className="brand-button-green px-5 py-2.5" onClick={() => { setEditing({ id: null, draft: blank() }); setUploading(false); }} disabled={busy}>
              <Plus className="h-4 w-4" aria-hidden="true" /> Add question
            </button>
          </div>
        ) : (
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <span className="pill bg-ink/5 text-ink/70"><Lock className="h-3.5 w-3.5" aria-hidden="true" /> From the course files (read-only)</span>
            {bank.questions.length > 0 && (
              <a className="brand-button-secondary px-4 py-2 text-sm" href={`${apiBase}/api/lms/admin/materials/${moduleId}/questions.csv`} download>
                <Download className="h-4 w-4" aria-hidden="true" /> Download
              </a>
            )}
          </div>
        )}
      </div>

      {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      {notice && <p role="status" className="rounded-xl border border-shonar/30 bg-mint p-3 text-sm">{notice}</p>}

      {uploading && bank.editable && (
        <SheetUpload<ImportResult>
          title={`Upload quiz questions — Day ${day}`}
          intro={
            <>
              <p>One question per row: <strong>Question</strong>, <strong>Option A</strong> … <strong>Option F</strong> (at least A and B), <strong>Correct</strong> (A, B, C …) and <strong>Difficulty</strong> (easy / medium / hard). Write in Bangla or English.</p>
              <p className="mt-1">The <strong>Day</strong> column is optional: leave it empty to add every question to Day {day}, or fill it to upload questions for several days in one file.</p>
            </>
          }
          templateUrl="/api/lms/admin/templates/questions.csv"
          currentUrl={bank.questions.length ? `/api/lms/admin/materials/${moduleId}/questions.csv` : undefined}
          importPath={`/api/lms/admin/materials/${moduleId}/questions/import`}
          query={`mode=${mode}`}
          options={
            <fieldset className="flex flex-wrap gap-3 text-sm">
              <legend className="mb-1.5 w-full font-semibold">When importing</legend>
              <label className={`flex cursor-pointer items-center gap-2 rounded-xl px-3 py-2 ring-1 ${mode === 'add' ? 'bg-mint ring-shonar' : 'ring-ink/15'}`}>
                <input type="radio" name={`mode-${moduleId}`} checked={mode === 'add'} onChange={() => setMode('add')} className="accent-[var(--brand-green)]" />
                Add to the questions already there
              </label>
              <label className={`flex cursor-pointer items-center gap-2 rounded-xl px-3 py-2 ring-1 ${mode === 'replace' ? 'bg-mint ring-shonar' : 'ring-ink/15'}`}>
                <input type="radio" name={`mode-${moduleId}`} checked={mode === 'replace'} onChange={() => setMode('replace')} className="accent-[var(--brand-green)]" />
                Replace the questions of the days in the file
              </label>
            </fieldset>
          }
          renderPreview={(p) => (
            <div className="rounded-xl bg-mint/60 p-3 text-sm">
              <p className="font-semibold">
                {p.questions} question{p.questions === 1 ? '' : 's'} ready
                {Object.keys(p.byDay).length > 0 && ` — ${Object.entries(p.byDay).map(([d, n]) => `Day ${d}: ${n}`).join(', ')}`}
              </p>
              {p.sample.length > 0 && (
                <ol className="mt-2 space-y-1.5">
                  {p.sample.map((q, i) => (
                    <li key={i} className="font-bangla">
                      <span className="font-semibold">{q.prompt}</span>
                      <span className="block text-xs text-ink/60">
                        {q.options.map((o, j) => `${String.fromCharCode(65 + j)}) ${o}${j === q.correct ? ' ✓' : ''}`).join('   ')} · {q.difficulty}
                      </span>
                    </li>
                  ))}
                  {p.questions > p.sample.length && <li className="text-xs text-ink/60">… and {p.questions - p.sample.length} more</li>}
                </ol>
              )}
            </div>
          )}
          canImport={(p) => p.questions > 0}
          importLabel={(p) => `Import ${p.questions} question${p.questions === 1 ? '' : 's'}`}
          confirmText={(p) => (p.mode === 'replace' ? `Replace the current questions of ${Object.keys(p.byDay).map((d) => `Day ${d}`).join(', ')} with the ${p.questions} in this file? Results students already got are kept.` : null)}
          onImported={(p) => {
            setUploading(false);
            setNotice(`Imported ${p.imported} question${p.imported === 1 ? '' : 's'}${p.retired ? `, ${p.retired} old one${p.retired === 1 ? '' : 's'} replaced` : ''}${p.errors.length ? `; ${p.errors.length} row(s) skipped` : ''}.`);
            load();
            onChanged?.();
          }}
          onClose={() => setUploading(false)}
        />
      )}

      {editing && (
        <form onSubmit={(e) => save(e)} className="space-y-4 rounded-[1.5rem] border-2 border-shonar/40 bg-white p-5">
          <div className="flex items-center justify-between">
            <h3 className="font-bold">{editing.id ? 'Edit question' : 'New question'}</h3>
            <button type="button" className="rounded-full p-1.5 hover:bg-mint" onClick={() => setEditing(null)} aria-label="Cancel"><X className="h-5 w-5" /></button>
          </div>
          <label className="block">
            <span className="mb-1.5 block text-sm font-semibold">Question</span>
            <textarea
              className="form-field font-bangla"
              rows={2}
              maxLength={1000}
              value={editing.draft.prompt}
              onChange={(e) => setEditing({ ...editing, draft: { ...editing.draft, prompt: e.target.value } })}
              autoFocus
              required
            />
          </label>
          <fieldset>
            <legend className="mb-1.5 text-sm font-semibold">Answers — click the circle of the correct one</legend>
            <div className="space-y-2">
              {editing.draft.options.map((o, i) => {
                const right = editing.draft.correct === i;
                return (
                  <div key={i} className={`flex items-center gap-2 rounded-xl border p-1.5 ${right ? 'border-shonar bg-mint' : 'border-ink/10'}`}>
                    <button
                      type="button"
                      className="rounded-full p-1"
                      onClick={() => setEditing({ ...editing, draft: { ...editing.draft, correct: i } })}
                      aria-label={`Option ${i + 1} is correct`}
                      aria-pressed={right}
                    >
                      {right ? <CheckCircle2 className="h-6 w-6 text-shonar" /> : <Circle className="h-6 w-6 text-ink/30" />}
                    </button>
                    <span className="w-5 text-sm font-bold text-ink/50">{String.fromCharCode(65 + i)}</span>
                    <input
                      className="form-field font-bangla flex-1 py-2"
                      value={o}
                      maxLength={300}
                      placeholder={i < 2 ? 'Required' : 'Optional'}
                      onChange={(e) => {
                        const options = [...editing.draft.options];
                        options[i] = e.target.value;
                        setEditing({ ...editing, draft: { ...editing.draft, options } });
                      }}
                    />
                    {editing.draft.options.length > 2 && (
                      <button
                        type="button"
                        className="rounded-full p-1.5 text-ink/40 hover:bg-red-50 hover:text-red-700"
                        aria-label={`Remove option ${i + 1}`}
                        onClick={() => {
                          const options = editing.draft.options.filter((_, j) => j !== i);
                          const c = editing.draft.correct;
                          setEditing({ ...editing, draft: { ...editing.draft, options, correct: c === i ? 0 : c > i ? c - 1 : c } });
                        }}
                      >
                        <X className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
            {editing.draft.options.length < 6 && (
              <button type="button" className="mt-2 text-sm font-semibold text-shonar hover:underline" onClick={() => setEditing({ ...editing, draft: { ...editing.draft, options: [...editing.draft.options, ''] } })}>
                + Add option
              </button>
            )}
          </fieldset>
          <fieldset className="flex flex-wrap items-center gap-2">
            <legend className="mb-1.5 w-full text-sm font-semibold">Difficulty</legend>
            {LEVELS.map((l) => (
              <button
                key={l.id}
                type="button"
                aria-pressed={editing.draft.difficulty === l.id}
                onClick={() => setEditing({ ...editing, draft: { ...editing.draft, difficulty: l.id } })}
                className={`rounded-full px-4 py-1.5 text-sm font-semibold ring-1 ${editing.draft.difficulty === l.id ? `${l.tone} ring-current` : 'ring-ink/15 hover:bg-cream'}`}
              >
                {l.label}
              </button>
            ))}
          </fieldset>
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className="brand-button-secondary px-5" onClick={() => setEditing(null)} disabled={busy}>Cancel</button>
            {!editing.id && (
              <button type="button" className="brand-button-secondary px-5" onClick={(e) => save(e as unknown as FormEvent, true)} disabled={busy}>
                Save &amp; add another
              </button>
            )}
            <button type="submit" className="brand-button-green px-6" disabled={busy}>
              {busy && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />} Save
            </button>
          </div>
        </form>
      )}

      {bank.questions.length === 0 && !editing ? (
        <p className="rounded-[1.5rem] bg-cream p-8 text-center text-ink/60">No questions for Day {day} yet.</p>
      ) : (
        <ol className="space-y-3">
          {bank.questions.map((q, n) => {
            const level = LEVELS.find((l) => l.id === q.difficulty) ?? LEVELS[0];
            return (
              <li key={q.id} className="rounded-[1.5rem] border border-ink/10 bg-white p-4 sm:p-5">
                <div className="flex items-start gap-3">
                  <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-ink/5 text-sm font-bold">{n + 1}</span>
                  <div className="min-w-0 flex-1">
                    <p className="font-bangla font-semibold">{q.prompt}</p>
                    <ul className="mt-2 grid gap-1.5 sm:grid-cols-2">
                      {q.options.map((o, i) => (
                        <li key={i} className={`font-bangla flex items-start gap-2 rounded-lg px-2.5 py-1.5 text-sm ${i === q.correct ? 'bg-mint font-semibold text-shonar' : 'bg-cream/60'}`}>
                          {i === q.correct ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-label="Correct" /> : <span className="w-4 shrink-0 text-center text-ink/40">{String.fromCharCode(65 + i)}</span>}
                          {o}
                        </li>
                      ))}
                    </ul>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-2">
                    <span className={`pill text-xs ${level.tone}`}>{level.label}</span>
                    {bank.editable && (
                      <span className="flex gap-1">
                        <button type="button" className="rounded-lg p-1.5 hover:bg-mint" onClick={() => setEditing({ id: q.id, draft: { prompt: q.prompt, options: [...q.options], correct: q.correct, difficulty: q.difficulty } })} aria-label="Edit question" disabled={busy}>
                          <Pencil className="h-4 w-4" />
                        </button>
                        <button type="button" className="rounded-lg p-1.5 text-red-700 hover:bg-red-50" onClick={() => remove(q)} aria-label="Remove question" disabled={busy}>
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </span>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
