import { useState, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, FileSpreadsheet, FlaskConical, Lightbulb, ClipboardList, Loader2, Plus, Save, Trash2 } from 'lucide-react';
import { SheetUpload, type SheetError } from './SheetUpload';
import { staffApi } from '../api';
import type { DayDetail, GuideLab, PracticeTask } from '../../lms/api';

type Trainer = { prep: string[]; tips: string[]; checklist: string[] };
type Guide = NonNullable<DayDetail['guide']> & { trainer?: Trainer };
type Practice = NonNullable<DayDetail['practice']>;

type ContentImport = {
  errors: SheetError[];
  counts: { goals: number; labs: number; steps: number; problems: number; shortcuts: number; tasks: number; selfCheck: number; trainerNotes: number; intro: boolean; homework: boolean };
  labs: { title: string; steps: number }[];
  tasks: { title: string; lines: number }[];
};

type Form = {
  intro: string;
  goals: string;
  labs: GuideLab[];
  shortcuts: { keys: string; action: string }[];
  prep: string;
  tips: string;
  checklist: string;
  instructions: string;
  tasks: PracticeTask[];
  selfCheck: string;
  homework: string;
};

const toLines = (s: string) => s.split('\n').map((x) => x.trim()).filter(Boolean);

function toForm(guide: Guide | null, practice: Practice | null): Form {
  return {
    intro: guide?.intro ?? '',
    goals: (guide?.goals ?? []).join('\n'),
    labs: guide?.labs?.map((l) => ({ ...l, steps: [...l.steps], problems: [...(l.problems ?? [])] })) ?? [],
    shortcuts: guide?.shortcuts ? [...guide.shortcuts] : [],
    prep: (guide?.trainer?.prep ?? []).join('\n'),
    tips: (guide?.trainer?.tips ?? []).join('\n'),
    checklist: (guide?.trainer?.checklist ?? []).join('\n'),
    instructions: practice?.instructions ?? '',
    tasks: practice?.tasks?.map((t) => ({ ...t, items: [...t.items] })) ?? [],
    selfCheck: (practice?.selfCheck ?? []).join('\n'),
    homework: practice?.homework ?? '',
  };
}

const newLab = (n: number): GuideLab => ({ title: `Lab ${n}`, goal: '', steps: [{ do: '', expect: '' }], problems: [] });
const newTask = (n: number): PracticeTask => ({ title: `Task ${n}`, items: [{ type: 'step', text: '' }], done: '' });

/** Move item i of a list by `dir` (-1 up, +1 down). */
function moved<T>(list: T[], i: number, dir: number) {
  const j = i + dir;
  if (j < 0 || j >= list.length) return list;
  const out = [...list];
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}

/**
 * Write a day's guided lab, practice tasks and trainer notes (staff-made courses).
 * Students see the same layout as the built-in course: lab steps and tasks become tick boxes.
 */
export function DayContentEditor({
  moduleId,
  day,
  guide,
  practice,
  updated,
  onSaved,
}: {
  moduleId: number;
  day: number;
  guide: Guide | null;
  practice: Practice | null;
  updated: { by: string | null; at: string } | null;
  onSaved: () => void;
}) {
  const [form, setForm] = useState<Form>(() => toForm(guide, practice));
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [uploading, setUploading] = useState(false);
  const hasContent = Boolean(guide || practice);

  const set = (patch: Partial<Form>) => {
    setForm((f) => ({ ...f, ...patch }));
    setDirty(true);
    setMsg(null);
  };
  const setLab = (i: number, patch: Partial<GuideLab>) => set({ labs: form.labs.map((l, j) => (j === i ? { ...l, ...patch } : l)) });
  const setTask = (i: number, patch: Partial<PracticeTask>) => set({ tasks: form.tasks.map((t, j) => (j === i ? { ...t, ...patch } : t)) });

  const save = async () => {
    setBusy(true);
    setMsg(null);
    try {
      await staffApi(`/api/lms/admin/materials/${moduleId}/content`, {
        method: 'PUT',
        body: {
          guide: {
            intro: form.intro,
            goals: toLines(form.goals),
            labs: form.labs,
            shortcuts: form.shortcuts,
            trainer: { prep: toLines(form.prep), tips: toLines(form.tips), checklist: toLines(form.checklist) },
          },
          practice: { instructions: form.instructions, tasks: form.tasks, selfCheck: toLines(form.selfCheck), homework: form.homework },
        },
      });
      setDirty(false);
      setMsg({ ok: true, text: 'Saved. Students see the changes the next time they open this day.' });
      onSaved();
    } catch (e) {
      setMsg({ ok: false, text: e instanceof Error ? e.message : 'Could not save' });
    } finally {
      setBusy(false);
    }
  };

  const saveBar = (
    <div className="sticky bottom-3 z-10 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-ink/10 bg-white/95 p-3 shadow-lg backdrop-blur">
      <span className="text-sm text-ink/60">
        {msg ? <span className={msg.ok ? 'text-shonar' : 'text-red-700'} role={msg.ok ? 'status' : 'alert'}>{msg.text}</span> : dirty ? 'Unsaved changes' : updated ? `Last saved by ${updated.by ?? 'staff'} · ${new Date(updated.at).toLocaleString('en-GB', { timeZone: 'Asia/Dhaka', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : 'Nothing written yet'}
      </span>
      <button type="button" className="brand-button-green px-6 py-2.5" onClick={save} disabled={busy || !dirty}>
        {busy ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Save className="h-4 w-4" aria-hidden="true" />} Save Day {day}
      </button>
    </div>
  );

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 rounded-2xl bg-mint p-4 text-sm text-ink/80 sm:flex-row sm:items-center sm:justify-between">
        <p>Write in Bangla or English below, or upload everything at once from Excel. Every lab step and practice task becomes a tick box for students and counts in their class progress. Leave a section empty to hide it.</p>
        <button type="button" className="brand-button-secondary shrink-0 bg-white px-4 py-2 text-sm" onClick={() => setUploading(true)} disabled={uploading}>
          <FileSpreadsheet className="h-4 w-4" aria-hidden="true" /> Upload from Excel
        </button>
      </div>

      {uploading && (
        <SheetUpload<ContentImport>
          title={`Upload lab & practice — Day ${day}`}
          intro={
            <>
              <p>
                One line per row with the columns <strong>Type</strong>, <strong>Title</strong>, <strong>Text</strong>, <strong>Expected result / Fix</strong>. Types:{' '}
                <code>intro</code>, <code>goal</code>, <code>lab</code> (then its <code>step</code> and <code>problem</code> rows), <code>shortcut</code>,{' '}
                <code>instructions</code>, <code>task</code> (then its <code>task step</code>, <code>task note</code>, <code>done</code> rows),{' '}
                <code>self check</code>, <code>homework</code>, and trainer notes <code>prep</code>, <code>tip</code>, <code>checklist</code>.
              </p>
              <p className="mt-1">The template has a filled example. Importing <strong>replaces</strong> this day’s lab, practice and trainer notes.</p>
            </>
          }
          templateUrl="/api/lms/admin/templates/lab-practice.csv"
          currentUrl={hasContent ? `/api/lms/admin/materials/${moduleId}/lab-practice.csv` : undefined}
          importPath={`/api/lms/admin/materials/${moduleId}/content/import`}
          renderPreview={(p) => {
            const c = p.counts;
            const parts = [
              c.intro && 'introduction',
              c.goals && `${c.goals} goals`,
              c.labs && `${c.labs} labs (${c.steps} steps${c.problems ? `, ${c.problems} problems` : ''})`,
              c.shortcuts && `${c.shortcuts} shortcuts`,
              c.tasks && `${c.tasks} practice tasks`,
              c.selfCheck && `${c.selfCheck} self-check lines`,
              c.homework && 'homework',
              c.trainerNotes && `${c.trainerNotes} trainer notes`,
            ].filter(Boolean);
            return (
              <div className="rounded-xl bg-mint/60 p-3 text-sm">
                <p className="font-semibold">{parts.length ? `Ready: ${parts.join(', ')}` : 'Nothing usable was found in this file.'}</p>
                {(p.labs.length > 0 || p.tasks.length > 0) && (
                  <ul className="font-bangla mt-2 space-y-0.5 text-ink/75">
                    {p.labs.map((l, i) => <li key={`l${i}`}>🧪 {l.title} — {l.steps} steps</li>)}
                    {p.tasks.map((t, i) => <li key={`t${i}`}>📝 {t.title} — {t.lines} lines</li>)}
                  </ul>
                )}
              </div>
            );
          }}
          canImport={(p) => Object.values(p.counts).some(Boolean)}
          importLabel={() => `Import into Day ${day}`}
          confirmText={() => (hasContent || dirty ? `Replace Day ${day}'s current lab, practice and trainer notes with this file?${dirty ? ' Your unsaved changes below will be lost.' : ''}` : null)}
          onImported={() => {
            setUploading(false);
            setDirty(false);
            onSaved();
          }}
          onClose={() => setUploading(false)}
        />
      )}

      {/* Guided lab */}
      <Section icon={<FlaskConical className="h-5 w-5 text-shonar" />} title="Guided lab">
        <Area label="Introduction" rows={3} value={form.intro} onChange={(v) => set({ intro: v })} />
        <Area label="Learning goals — one per line" rows={3} value={form.goals} onChange={(v) => set({ goals: v })} />

        {form.labs.map((lab, li) => (
          <div key={li} className="rounded-2xl border border-ink/10 bg-cream/50 p-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="pill bg-shonar text-white">Lab {li + 1}</span>
              <input className="form-field font-bangla min-w-0 flex-1 py-2 font-semibold" value={lab.title} maxLength={200} placeholder="Lab title" onChange={(e) => setLab(li, { title: e.target.value })} aria-label={`Lab ${li + 1} title`} />
              <RowTools onUp={() => set({ labs: moved(form.labs, li, -1) })} onDown={() => set({ labs: moved(form.labs, li, 1) })} onRemove={() => window.confirm(`Remove Lab ${li + 1}?`) && set({ labs: form.labs.filter((_, j) => j !== li) })} label={`lab ${li + 1}`} />
            </div>
            <input className="form-field font-bangla mt-2 py-2" value={lab.goal} maxLength={600} placeholder="What the student will be able to do" onChange={(e) => setLab(li, { goal: e.target.value })} aria-label={`Lab ${li + 1} goal`} />

            <p className="mb-1 mt-4 text-sm font-semibold">Steps</p>
            <ol className="space-y-2">
              {lab.steps.map((s, si) => (
                <li key={si} className="flex flex-col gap-2 rounded-xl bg-white p-2 sm:flex-row sm:items-start">
                  <span className="mt-2 w-6 shrink-0 text-center text-sm font-bold text-ink/50">{si + 1}</span>
                  <input className="form-field font-bangla flex-1 py-2" value={s.do} maxLength={600} placeholder="What to do" onChange={(e) => setLab(li, { steps: lab.steps.map((x, j) => (j === si ? { ...x, do: e.target.value } : x)) })} aria-label={`Lab ${li + 1} step ${si + 1}`} />
                  <input className="form-field font-bangla flex-1 py-2" value={s.expect} maxLength={600} placeholder="What they should see (optional)" onChange={(e) => setLab(li, { steps: lab.steps.map((x, j) => (j === si ? { ...x, expect: e.target.value } : x)) })} aria-label={`Lab ${li + 1} step ${si + 1} result`} />
                  <RowTools onUp={() => setLab(li, { steps: moved(lab.steps, si, -1) })} onDown={() => setLab(li, { steps: moved(lab.steps, si, 1) })} onRemove={() => setLab(li, { steps: lab.steps.filter((_, j) => j !== si) })} label={`step ${si + 1}`} />
                </li>
              ))}
            </ol>
            <AddButton onClick={() => setLab(li, { steps: [...lab.steps, { do: '', expect: '' }] })}>Add step</AddButton>

            <p className="mb-1 mt-4 text-sm font-semibold">Common problems (optional)</p>
            <ul className="space-y-2">
              {lab.problems.map((p, pi) => (
                <li key={pi} className="flex flex-col gap-2 rounded-xl bg-white p-2 sm:flex-row">
                  <input className="form-field font-bangla flex-1 py-2" value={p.problem} maxLength={400} placeholder="Problem" onChange={(e) => setLab(li, { problems: lab.problems.map((x, j) => (j === pi ? { ...x, problem: e.target.value } : x)) })} aria-label="Problem" />
                  <input className="form-field font-bangla flex-1 py-2" value={p.fix} maxLength={600} placeholder="Fix" onChange={(e) => setLab(li, { problems: lab.problems.map((x, j) => (j === pi ? { ...x, fix: e.target.value } : x)) })} aria-label="Fix" />
                  <RowTools onRemove={() => setLab(li, { problems: lab.problems.filter((_, j) => j !== pi) })} label="problem" />
                </li>
              ))}
            </ul>
            <AddButton onClick={() => setLab(li, { problems: [...lab.problems, { problem: '', fix: '' }] })}>Add problem &amp; fix</AddButton>
          </div>
        ))}
        <button type="button" className="brand-button-secondary px-4 py-2 text-sm" onClick={() => set({ labs: [...form.labs, newLab(form.labs.length + 1)] })}>
          <Plus className="h-4 w-4" aria-hidden="true" /> Add lab
        </button>

        <div>
          <p className="mb-1 text-sm font-semibold">Keyboard shortcuts (optional)</p>
          <ul className="space-y-2">
            {form.shortcuts.map((s, i) => (
              <li key={i} className="flex gap-2">
                <input className="form-field w-40 py-2 font-mono" value={s.keys} maxLength={60} placeholder="Ctrl + C" onChange={(e) => set({ shortcuts: form.shortcuts.map((x, j) => (j === i ? { ...x, keys: e.target.value } : x)) })} aria-label="Keys" />
                <input className="form-field font-bangla flex-1 py-2" value={s.action} maxLength={200} placeholder="What it does" onChange={(e) => set({ shortcuts: form.shortcuts.map((x, j) => (j === i ? { ...x, action: e.target.value } : x)) })} aria-label="Action" />
                <RowTools onRemove={() => set({ shortcuts: form.shortcuts.filter((_, j) => j !== i) })} label="shortcut" />
              </li>
            ))}
          </ul>
          <AddButton onClick={() => set({ shortcuts: [...form.shortcuts, { keys: '', action: '' }] })}>Add shortcut</AddButton>
        </div>
      </Section>

      {/* Practice */}
      <Section icon={<ClipboardList className="h-5 w-5 text-shonar" />} title="Practice">
        <Area label="Instructions" rows={2} value={form.instructions} onChange={(v) => set({ instructions: v })} />
        {form.tasks.map((t, ti) => (
          <div key={ti} className="rounded-2xl border border-ink/10 bg-cream/50 p-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="pill bg-shonar text-white">Task {ti + 1}</span>
              <input className="form-field font-bangla min-w-0 flex-1 py-2 font-semibold" value={t.title} maxLength={200} placeholder="Task title" onChange={(e) => setTask(ti, { title: e.target.value })} aria-label={`Task ${ti + 1} title`} />
              <RowTools onUp={() => set({ tasks: moved(form.tasks, ti, -1) })} onDown={() => set({ tasks: moved(form.tasks, ti, 1) })} onRemove={() => window.confirm(`Remove Task ${ti + 1}?`) && set({ tasks: form.tasks.filter((_, j) => j !== ti) })} label={`task ${ti + 1}`} />
            </div>
            <ul className="mt-3 space-y-2">
              {t.items.map((it, ii) => (
                <li key={ii} className="flex gap-2 rounded-xl bg-white p-2">
                  <select className="form-field w-28 py-2 text-sm" value={it.type} onChange={(e) => setTask(ti, { items: t.items.map((x, j) => (j === ii ? { ...x, type: e.target.value as 'step' | 'note' } : x)) })} aria-label="Line type">
                    <option value="step">Step</option>
                    <option value="note">Note</option>
                  </select>
                  <input className="form-field font-bangla flex-1 py-2" value={it.text} maxLength={600} onChange={(e) => setTask(ti, { items: t.items.map((x, j) => (j === ii ? { ...x, text: e.target.value } : x)) })} aria-label={`Task ${ti + 1} line ${ii + 1}`} />
                  <RowTools onUp={() => setTask(ti, { items: moved(t.items, ii, -1) })} onDown={() => setTask(ti, { items: moved(t.items, ii, 1) })} onRemove={() => setTask(ti, { items: t.items.filter((_, j) => j !== ii) })} label="line" />
                </li>
              ))}
            </ul>
            <AddButton onClick={() => setTask(ti, { items: [...t.items, { type: 'step', text: '' }] })}>Add line</AddButton>
            <input className="form-field font-bangla mt-3 py-2" value={t.done} maxLength={400} placeholder="How the student knows it is done (optional)" onChange={(e) => setTask(ti, { done: e.target.value })} aria-label={`Task ${ti + 1} done when`} />
          </div>
        ))}
        <button type="button" className="brand-button-secondary px-4 py-2 text-sm" onClick={() => set({ tasks: [...form.tasks, newTask(form.tasks.length + 1)] })}>
          <Plus className="h-4 w-4" aria-hidden="true" /> Add practice task
        </button>
        <Area label="Self-check — one statement per line (students answer “I can” / “Need more practice”)" rows={3} value={form.selfCheck} onChange={(v) => set({ selfCheck: v })} />
        <Area label="Homework" rows={2} value={form.homework} onChange={(v) => set({ homework: v })} />
      </Section>

      {/* Trainer notes */}
      <Section icon={<Lightbulb className="h-5 w-5 text-shonar" />} title="Trainer notes (staff only)">
        <div className="grid gap-4 lg:grid-cols-3">
          <Area label="Preparation — one per line" rows={4} value={form.prep} onChange={(v) => set({ prep: v })} />
          <Area label="Tips — one per line" rows={4} value={form.tips} onChange={(v) => set({ tips: v })} />
          <Area label="End-of-lab checklist — one per line" rows={4} value={form.checklist} onChange={(v) => set({ checklist: v })} />
        </div>
      </Section>

      {saveBar}
    </div>
  );
}

function Section({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <section className="space-y-4 rounded-[1.75rem] border border-ink/10 bg-white p-5 sm:p-6">
      <h3 className="flex items-center gap-2 text-lg font-bold">{icon}{title}</h3>
      {children}
    </section>
  );
}

function Area({ label, value, onChange, rows }: { label: string; value: string; onChange: (v: string) => void; rows: number }) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-sm font-semibold">{label}</span>
      <textarea className="form-field font-bangla" rows={rows} value={value} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

function AddButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" className="mt-2 text-sm font-semibold text-shonar hover:underline" onClick={onClick}>
      + {children}
    </button>
  );
}

function RowTools({ onUp, onDown, onRemove, label }: { onUp?: () => void; onDown?: () => void; onRemove: () => void; label: string }) {
  return (
    <span className="flex shrink-0 items-center gap-0.5 self-center">
      {onUp && <button type="button" className="rounded-lg p-1.5 text-ink/50 hover:bg-mint" onClick={onUp} aria-label={`Move ${label} up`}><ArrowUp className="h-4 w-4" /></button>}
      {onDown && <button type="button" className="rounded-lg p-1.5 text-ink/50 hover:bg-mint" onClick={onDown} aria-label={`Move ${label} down`}><ArrowDown className="h-4 w-4" /></button>}
      <button type="button" className="rounded-lg p-1.5 text-ink/50 hover:bg-red-50 hover:text-red-700" onClick={onRemove} aria-label={`Remove ${label}`}><Trash2 className="h-4 w-4" /></button>
    </span>
  );
}
