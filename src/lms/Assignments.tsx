import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, CheckCircle2, Clock, Download, FileText, Loader2, Paperclip, Send, Trash2 } from 'lucide-react';
import { apiBase, networkErrorMessage } from '../app/lib/freeCourse';
import { api, ApiError, bn } from './api';
import { Spinner } from './ui';

type Item = {
  id: number; courseTitle: string | null; courseTitleBn: string | null; day: number | null; batch: string | null; title: string; instructions: string;
  dueAt: string | null; maxMarks: number; allowFiles: boolean; allowLate: boolean; status: 'todo' | 'draft' | 'submitted' | 'graded'; late: boolean; marks: number | null;
};
type Submission = { id: number; answer: string; files: { id: string; name: string; size: number; type: string }[]; submittedAt: string | null; late: boolean; marks: number | null; feedback: string | null; gradedBy: string | null; gradedAt: string | null };

const BN_MONTHS = ['জানুয়ারি', 'ফেব্রুয়ারি', 'মার্চ', 'এপ্রিল', 'মে', 'জুন', 'জুলাই', 'আগস্ট', 'সেপ্টেম্বর', 'অক্টোবর', 'নভেম্বর', 'ডিসেম্বর'];
export function bnDateTime12(iso: string) {
  const d = new Date(new Date(iso).getTime() + 6 * 3600e3);
  const h = d.getUTCHours();
  return `${bn(d.getUTCDate())} ${BN_MONTHS[d.getUTCMonth()]}, ${bn(((h + 11) % 12) + 1)}:${bn(String(d.getUTCMinutes()).padStart(2, '0'))} ${h < 12 ? 'AM' : 'PM'}`;
}
const STATUS: Record<Item['status'], [string, string]> = {
  todo: ['জমা দেওয়া বাকি', 'bg-sunrise/40 text-ink'],
  draft: ['খসড়া — জমা হয়নি', 'bg-amber-100 text-amber-900'],
  submitted: ['জমা হয়েছে', 'bg-sky-100 text-sky-800'],
  graded: ['মূল্যায়ন হয়েছে', 'bg-mint text-shonar'],
};
const kb = (n: number) => (n > 1024 * 1024 ? `${bn((n / 1024 / 1024).toFixed(1))} MB` : `${bn(Math.ceil(n / 1024))} KB`);

/** All assignments of the student's courses. */
export function AssignmentList() {
  const [items, setItems] = useState<Item[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    api<{ assignments: Item[] }>('/me/assignments')
      .then((r) => setItems(r.assignments))
      .catch((e) => setError(e instanceof ApiError ? e.message : 'অ্যাসাইনমেন্ট লোড করা যায়নি।'));
  }, []);
  return (
    <div className="space-y-6">
      <h1 className="flex items-center gap-3 text-2xl font-bold sm:text-3xl"><FileText className="h-7 w-7 text-shonar" aria-hidden="true" /> অ্যাসাইনমেন্ট</h1>
      {error && <p role="alert" className="rounded-2xl bg-red-50 p-4 text-red-800">{error}</p>}
      {!items && !error && <Spinner />}
      {items && items.length === 0 && <p className="surface-card p-8 text-center text-ink/70">এখনো কোনো অ্যাসাইনমেন্ট দেওয়া হয়নি।</p>}
      <ul className="space-y-3">
        {items?.map((a) => {
          const overdue = a.dueAt && new Date(a.dueAt) < new Date() && (a.status === 'todo' || a.status === 'draft');
          return (
            <li key={a.id}>
              <a href={`#/assignment/${a.id}`} className="surface-card flex flex-col gap-2 p-5 hover:ring-2 hover:ring-shonar/30 sm:flex-row sm:items-center">
                <div className="min-w-0 flex-1">
                  <p className="font-bold">{a.title}</p>
                  <p className="text-xs text-ink/60">{a.courseTitleBn || a.courseTitle}{a.day ? ` · দিন ${bn(a.day)}` : ''} · পূর্ণমান {bn(a.maxMarks)}</p>
                  {a.dueAt && <p className={`mt-1 flex items-center gap-1 text-xs ${overdue ? 'font-semibold text-red-700' : 'text-ink/60'}`}><Clock className="h-3.5 w-3.5" aria-hidden="true" /> জমার শেষ সময় {bnDateTime12(a.dueAt)}{overdue ? (a.allowLate ? ' — সময় পেরিয়েছে (দেরিতে জমা দেওয়া যাবে)' : ' — সময় শেষ') : ''}</p>}
                </div>
                <div className="flex items-center gap-2">
                  {a.status === 'graded' && <span className="text-lg font-bold text-shonar">{bn(a.marks ?? 0)}/{bn(a.maxMarks)}</span>}
                  <span className={`rounded-full px-3 py-1 text-xs font-semibold ${STATUS[a.status][1]}`}>{STATUS[a.status][0]}{a.late && a.status !== 'todo' ? ' (দেরিতে)' : ''}</span>
                </div>
              </a>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** One assignment: instructions, answer box, files, submit; marks and feedback once graded. */
export function AssignmentView({ id }: { id: number }) {
  const [data, setData] = useState<{ assignment: Item; submission: Submission | null; editable: { ok: boolean; why: string | null } } | null>(null);
  const [answer, setAnswer] = useState('');
  const [busy, setBusy] = useState<'' | 'save' | 'submit' | 'upload'>('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const file = useRef<HTMLInputElement>(null);

  const load = () =>
    api<NonNullable<typeof data>>(`/me/assignments/${id}`)
      .then((r) => {
        setData(r);
        setAnswer(r.submission?.answer ?? '');
      })
      .catch((e) => setError(e instanceof ApiError ? e.message : 'অ্যাসাইনমেন্ট লোড করা যায়নি।'));

  useEffect(() => {
    load();
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async (submit: boolean) => {
    setBusy(submit ? 'submit' : 'save');
    setError('');
    setNotice('');
    try {
      await api(`/me/assignments/${id}`, { method: 'PUT', body: { answer, submit } });
      setNotice(submit ? 'জমা হয়েছে। মূল্যায়নের পর নম্বর ও মন্তব্য এখানে দেখা যাবে।' : 'খসড়া সেভ হয়েছে — জমা দিতে ভুলবেন না।');
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'সেভ করা যায়নি।');
    } finally {
      setBusy('');
    }
  };

  const upload = async (f: File | undefined) => {
    if (!f) return;
    setError('');
    if (f.size > 10 * 1024 * 1024) return setError('ফাইলটি ১০ MB-এর চেয়ে ছোট হতে হবে।');
    setBusy('upload');
    try {
      // Keep the typed answer as a draft first, so nothing is lost
      if (answer !== (data?.submission?.answer ?? '')) await api(`/me/assignments/${id}`, { method: 'PUT', body: { answer, submit: false } });
      const res = await fetch(`${apiBase}/api/lms/me/assignments/${id}/files`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': f.type || 'application/octet-stream', 'X-LMS': '1', 'X-File-Name': encodeURIComponent(f.name) },
        body: f,
        signal: AbortSignal.timeout(120000),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error((d as { error?: string }).error || (res.status === 413 ? 'ফাইলটি ১০ MB-এর চেয়ে ছোট হতে হবে।' : 'ফাইল আপলোড করা যায়নি।'));
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : networkErrorMessage(e));
    } finally {
      setBusy('');
      if (file.current) file.current.value = '';
    }
  };

  const removeFile = async (fid: string) => {
    setBusy('upload');
    try {
      await api(`/me/assignments/${id}/files/${fid}`, { method: 'DELETE' });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'ফাইল সরানো যায়নি।');
    } finally {
      setBusy('');
    }
  };

  if (!data) return error ? <p role="alert" className="rounded-2xl bg-red-50 p-4 text-red-800">{error}</p> : <Spinner />;
  const { assignment: a, submission: s, editable } = data;
  const graded = Boolean(s?.gradedAt);

  return (
    <div className="mx-auto max-w-3xl space-y-5">
      <a href="#/assignments" className="inline-flex items-center gap-1 text-sm font-semibold text-shonar"><ArrowLeft className="h-4 w-4" aria-hidden="true" /> সব অ্যাসাইনমেন্ট</a>
      <section className="surface-card p-6">
        <p className="text-xs text-ink/60">{a.courseTitleBn || a.courseTitle}{a.day ? ` · দিন ${bn(a.day)}` : ''} · পূর্ণমান {bn(a.maxMarks)}</p>
        <h1 className="mt-1 text-2xl font-bold">{a.title}</h1>
        {a.dueAt && <p className="mt-1 flex items-center gap-1 text-sm text-ink/70"><Clock className="h-4 w-4" aria-hidden="true" /> জমার শেষ সময় {bnDateTime12(a.dueAt)}{a.allowLate ? '' : ' (এরপর জমা নেওয়া হবে না)'}</p>}
        {a.instructions && <p className="mt-4 whitespace-pre-line leading-7 text-ink/85">{a.instructions}</p>}
      </section>

      {graded && (
        <section className="rounded-[2rem] border border-shonar/30 bg-mint p-6">
          <p className="flex items-center gap-2 font-bold text-shonar"><CheckCircle2 className="h-5 w-5" aria-hidden="true" /> মূল্যায়ন হয়েছে</p>
          <p className="mt-2 text-4xl font-bold">{bn(s!.marks ?? 0)}<span className="text-xl text-ink/50">/{bn(a.maxMarks)}</span></p>
          {s!.feedback && <p className="mt-3 whitespace-pre-line rounded-xl bg-white p-3 text-ink/85">{s!.feedback}</p>}
          {s!.gradedBy && <p className="mt-2 text-xs text-ink/55">মূল্যায়ন করেছেন {s!.gradedBy}</p>}
        </section>
      )}

      <section className="surface-card space-y-4 p-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg font-bold">আপনার উত্তর</h2>
          {s?.submittedAt && <span className="rounded-full bg-sky-100 px-3 py-1 text-xs font-semibold text-sky-800">জমা হয়েছে {bnDateTime12(s.submittedAt)}{s.late ? ' (দেরিতে)' : ''}</span>}
        </div>
        {!editable.ok && <p className="rounded-xl bg-cream p-3 text-sm text-ink/70">{editable.why}</p>}
        <textarea className="form-field min-h-40" value={answer} onChange={(e) => setAnswer(e.target.value)} disabled={!editable.ok} maxLength={20000} placeholder="এখানে উত্তর লিখুন…" aria-label="উত্তর" />
        {a.allowFiles && (
          <div>
            <p className="mb-2 text-sm font-semibold">ফাইল <span className="font-normal text-ink/55">(PDF, ছবি, Word/Excel/PowerPoint, ZIP, TXT · প্রতিটি সর্বোচ্চ ১০ MB · মোট ৫টি)</span></p>
            <ul className="space-y-2">
              {s?.files.map((f) => (
                <li key={f.id} className="flex items-center gap-2 rounded-xl bg-cream px-3 py-2 text-sm">
                  <Paperclip className="h-4 w-4 shrink-0 text-shonar" aria-hidden="true" />
                  <a className="min-w-0 flex-1 truncate font-semibold text-shonar underline" href={`${apiBase}/api/lms/me/assignments/${id}/files/${f.id}`}>{f.name}</a>
                  <span className="text-xs text-ink/55">{kb(f.size)}</span>
                  <a className="rounded-lg p-1 text-ink/60 hover:bg-white" href={`${apiBase}/api/lms/me/assignments/${id}/files/${f.id}`} aria-label="ডাউনলোড"><Download className="h-4 w-4" /></a>
                  {editable.ok && <button type="button" className="rounded-lg p-1 text-ink/60 hover:bg-white hover:text-red-700" onClick={() => removeFile(f.id)} disabled={busy !== ''} aria-label={`${f.name} সরান`}><Trash2 className="h-4 w-4" /></button>}
                </li>
              ))}
            </ul>
            {editable.ok && (s?.files.length ?? 0) < 5 && (
              <>
                <button type="button" className="brand-button-secondary mt-2 px-4 py-2 text-sm" onClick={() => file.current?.click()} disabled={busy !== ''}>
                  {busy === 'upload' ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Paperclip className="h-4 w-4" aria-hidden="true" />} ফাইল যুক্ত করুন
                </button>
                <input ref={file} type="file" className="hidden" accept=".pdf,.jpg,.jpeg,.png,.webp,.docx,.xlsx,.pptx,.zip,.txt" onChange={(e) => upload(e.target.files?.[0])} />
              </>
            )}
          </div>
        )}
        {error && <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p>}
        {notice && <p role="status" className="rounded-xl bg-mint p-3 text-sm text-shonar">{notice}</p>}
        {editable.ok && (
          <div className="flex flex-col gap-2 sm:flex-row">
            <button type="button" className="brand-button-secondary flex-1" onClick={() => save(false)} disabled={busy !== ''}>{busy === 'save' && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />} খসড়া সেভ করুন</button>
            <button type="button" className="brand-button-green flex-1" onClick={() => save(true)} disabled={busy !== ''}>
              {busy === 'submit' ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Send className="h-4 w-4" aria-hidden="true" />} {s?.submittedAt ? 'আবার জমা দিন' : 'জমা দিন'}
            </button>
          </div>
        )}
      </section>
    </div>
  );
}
