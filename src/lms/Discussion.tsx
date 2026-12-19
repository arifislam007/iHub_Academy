import { useEffect, useState, type FormEvent } from 'react';
import { ArrowLeft, CheckCircle2, Lock, MessagesSquare, Pin, Plus, Send } from 'lucide-react';
import { api, ApiError, bn } from './api';
import { Spinner } from './ui';
import { bnDateTime12 } from './Assignments';

type Thread = { id: number; courseTitle: string | null; courseTitleBn: string | null; batch: string; day: number | null; title: string; body: string; author: string; byStaff: boolean; mine?: boolean; pinned: boolean; locked: boolean; answered: boolean; replies: number; staffReplied: boolean; lastPostAt: string; createdAt: string };
type Post = { id: number; author: string; byStaff: boolean; mine?: boolean; body: string; createdAt: string };
type Course = { courseId: number; title: string; titleBn: string; batch: string };

/** Questions and answers of the student's courses (their own batch). */
export function DiscussionList() {
  const [threads, setThreads] = useState<Thread[] | null>(null);
  const [courses, setCourses] = useState<Course[]>([]);
  const [asking, setAsking] = useState(false);
  const [form, setForm] = useState({ courseId: '', title: '', body: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = () =>
    api<{ threads: Thread[]; courses: Course[] }>('/me/discussion')
      .then((r) => {
        setThreads(r.threads);
        setCourses(r.courses);
        setForm((f) => ({ ...f, courseId: f.courseId || String(r.courses[0]?.courseId ?? '') }));
      })
      .catch((e) => setError(e instanceof ApiError ? e.message : 'আলোচনা লোড করা যায়নি।'));

  useEffect(() => {
    load();
  }, []);

  const ask = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const r = await api<{ id: number }>('/me/discussion', { method: 'POST', body: { courseId: Number(form.courseId), title: form.title, body: form.body } });
      window.location.hash = `#/discussion/${r.id}`;
    } catch (err) {
      setError(err instanceof Error ? err.message : 'প্রশ্ন পাঠানো যায়নি।');
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="flex items-center gap-3 text-2xl font-bold sm:text-3xl"><MessagesSquare className="h-7 w-7 text-shonar" aria-hidden="true" /> প্রশ্ন ও আলোচনা</h1>
        {courses.length > 0 && !asking && <button type="button" className="brand-button-green px-5 py-2.5" onClick={() => setAsking(true)}><Plus className="h-4 w-4" aria-hidden="true" /> প্রশ্ন করুন</button>}
      </div>
      {error && <p role="alert" className="rounded-2xl bg-red-50 p-4 text-red-800">{error}</p>}
      {asking && (
        <form onSubmit={ask} className="surface-card space-y-3 p-5">
          {courses.length > 1 && (
            <label className="block text-sm font-semibold">কোর্স
              <select className="form-field mt-1" value={form.courseId} onChange={(e) => setForm({ ...form, courseId: e.target.value })}>
                {courses.map((c) => <option key={c.courseId} value={c.courseId}>{c.titleBn || c.title}</option>)}
              </select>
            </label>
          )}
          <label className="block text-sm font-semibold">শিরোনাম<input className="form-field mt-1" maxLength={150} value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="যেমন: ফাইল সেভ করার শর্টকাট কাজ করছে না" required /></label>
          <label className="block text-sm font-semibold">বিস্তারিত<textarea className="form-field mt-1 min-h-28" maxLength={3000} value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} required /></label>
          <p className="text-xs text-ink/55">আপনার ব্যাচের সবাই ও ট্রেইনার প্রশ্নটি দেখতে পাবেন। ভদ্র ভাষা ব্যবহার করুন।</p>
          <div className="flex gap-2">
            <button type="button" className="brand-button-secondary flex-1" onClick={() => setAsking(false)}>বাতিল</button>
            <button type="submit" className="brand-button-green flex-1" disabled={busy}><Send className="h-4 w-4" aria-hidden="true" /> পাঠান</button>
          </div>
        </form>
      )}
      {!threads && !error && <Spinner />}
      {threads && threads.length === 0 && <p className="surface-card p-8 text-center text-ink/70">{courses.length ? 'এখনো কোনো প্রশ্ন নেই — প্রথম প্রশ্নটি আপনিই করুন!' : 'কোর্সে ভর্তি হলে এখানে প্রশ্ন করতে পারবেন।'}</p>}
      <ul className="space-y-2">
        {threads?.map((t) => (
          <li key={t.id}>
            <a href={`#/discussion/${t.id}`} className="surface-card flex flex-col gap-1 p-4 hover:ring-2 hover:ring-shonar/30 sm:flex-row sm:items-center">
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-2 font-semibold">{t.pinned && <Pin className="h-4 w-4 text-sunrise-deep" aria-label="পিন করা" />}{t.title}{t.locked && <Lock className="h-3.5 w-3.5 text-ink/50" aria-label="বন্ধ" />}</span>
                <span className="block text-xs text-ink/55">{t.courseTitleBn || t.courseTitle} · {t.mine ? 'আপনি' : t.author} · {bnDateTime12(t.lastPostAt)}</span>
              </span>
              <span className="flex items-center gap-2 text-xs">
                <span className="rounded-full bg-cream px-2 py-0.5">উত্তর {bn(t.replies)}</span>
                {(t.answered || t.staffReplied) && <span className="flex items-center gap-1 rounded-full bg-mint px-2 py-0.5 font-semibold text-shonar"><CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" /> ট্রেইনার উত্তর দিয়েছেন</span>}
              </span>
            </a>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function DiscussionThread({ id }: { id: number }) {
  const [data, setData] = useState<{ thread: Thread; posts: Post[] } | null>(null);
  const [reply, setReply] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = () =>
    api<{ thread: Thread; posts: Post[] }>(`/me/discussion/${id}`)
      .then(setData)
      .catch((e) => setError(e instanceof ApiError ? e.message : 'আলোচনাটি লোড করা যায়নি।'));

  useEffect(() => {
    load();
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  const send = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api(`/me/discussion/${id}/posts`, { method: 'POST', body: { body: reply } });
      setReply('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'উত্তর পাঠানো যায়নি।');
    } finally {
      setBusy(false);
    }
  };

  if (!data) return error ? <p role="alert" className="rounded-2xl bg-red-50 p-4 text-red-800">{error}</p> : <Spinner />;
  const t = data.thread;
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <a href="#/discussion" className="inline-flex items-center gap-1 text-sm font-semibold text-shonar"><ArrowLeft className="h-4 w-4" aria-hidden="true" /> সব প্রশ্ন</a>
      <article className="surface-card p-5">
        <p className="text-xs text-ink/55">{t.courseTitleBn || t.courseTitle}{t.day ? ` · দিন ${bn(t.day)}` : ''} · {t.mine ? 'আপনি' : t.author} · {bnDateTime12(t.createdAt)}</p>
        <h1 className="mt-1 text-xl font-bold">{t.title}</h1>
        <p className="mt-2 whitespace-pre-line leading-7 text-ink/85">{t.body}</p>
      </article>
      <ul className="space-y-2">
        {data.posts.map((p) => (
          <li key={p.id} className={`rounded-2xl p-4 ${p.byStaff ? 'border border-shonar/30 bg-mint' : 'surface-card'}`}>
            <p className="text-xs text-ink/60"><b className="text-ink">{p.mine ? 'আপনি' : p.author}</b>{p.byStaff && <span className="ml-1 rounded-full bg-shonar px-1.5 py-0.5 text-[10px] font-bold text-white">ট্রেইনার</span>} · {bnDateTime12(p.createdAt)}</p>
            <p className="mt-1 whitespace-pre-line text-sm leading-6">{p.body}</p>
          </li>
        ))}
      </ul>
      {t.locked ? (
        <p className="rounded-xl bg-cream p-3 text-sm text-ink/70"><Lock className="mr-1 inline h-4 w-4" aria-hidden="true" /> এই আলোচনাটি বন্ধ করা হয়েছে।</p>
      ) : (
        <form onSubmit={send} className="surface-card space-y-2 p-4">
          <label className="text-sm font-semibold" htmlFor="reply">উত্তর লিখুন</label>
          <textarea id="reply" className="form-field min-h-24" maxLength={3000} value={reply} onChange={(e) => setReply(e.target.value)} required />
          {error && <p role="alert" className="rounded-xl bg-red-50 p-2 text-sm text-red-800">{error}</p>}
          <div className="flex justify-end"><button type="submit" className="brand-button-green px-5 py-2 text-sm" disabled={busy || reply.trim().length < 2}><Send className="h-4 w-4" aria-hidden="true" /> পাঠান</button></div>
        </form>
      )}
    </div>
  );
}
