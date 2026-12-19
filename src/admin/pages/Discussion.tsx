import { useCallback, useEffect, useState } from 'react';
import { ArrowLeft, CheckCircle2, Eye, EyeOff, Lock, MessageSquare, Pin, Send, Unlock } from 'lucide-react';
import { fmtDateTime, staffApi } from '../api';

type Thread = { id: number; courseTitle: string; batch: string; day: number | null; title: string; body: string; author: string; byStaff: boolean; pinned: boolean; locked: boolean; answered: boolean; hidden: boolean; replies: number; staffReplied: boolean; lastPostAt: string; createdAt: string };
type Post = { id: number; author: string; byStaff: boolean; body: string; hidden: boolean; createdAt: string };
type Filter = 'unanswered' | 'all' | 'hidden';

/** Students' questions in the staff member's courses: answer and moderate. */
export function Discussion() {
  const [filter, setFilter] = useState<Filter>('unanswered');
  const [threads, setThreads] = useState<Thread[]>([]);
  const [open, setOpen] = useState<{ thread: Thread; posts: Post[] } | null>(null);
  const [reply, setReply] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      setThreads((await staffApi<{ threads: Thread[] }>(`/api/lms/admin/discussion?filter=${filter}`)).threads);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load questions.');
    }
  }, [filter]);

  useEffect(() => {
    load();
  }, [load]);

  const openThread = async (id: number) => {
    setError('');
    try {
      setOpen(await staffApi(`/api/lms/admin/discussion/${id}`));
      setReply('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not open the question.');
    }
  };

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError('');
    try {
      await fn();
      if (open) await openThread(open.thread.id);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Action failed');
    } finally {
      setBusy(false);
    }
  };

  const flag = (patch: Partial<Pick<Thread, 'pinned' | 'locked' | 'answered' | 'hidden'>>) => act(() => staffApi(`/api/lms/admin/discussion/${open!.thread.id}`, { method: 'PATCH', body: patch }));

  if (open) {
    const t = open.thread;
    return (
      <div className="space-y-4">
        <button type="button" className="inline-flex items-center gap-1 text-sm font-semibold text-shonar" onClick={() => setOpen(null)}><ArrowLeft className="h-4 w-4" aria-hidden="true" /> All questions</button>
        {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
        <article className={`rounded-2xl border p-5 ${t.hidden ? 'border-red-200 bg-red-50/50' : 'border-ink/10 bg-white'}`}>
          <p className="text-xs text-ink/55">{t.courseTitle} · batch {t.batch}{t.day ? ` · Day ${t.day}` : ''} · {t.author} · {fmtDateTime(t.createdAt)}</p>
          <h2 className="mt-1 text-xl font-bold">{t.title}</h2>
          <p className="mt-2 whitespace-pre-line text-ink/85">{t.body}</p>
          <div className="mt-4 flex flex-wrap gap-2 text-xs font-semibold">
            <button type="button" className="rounded-full bg-cream px-3 py-1.5 ring-1 ring-ink/10" disabled={busy} onClick={() => flag({ answered: !t.answered })}><CheckCircle2 className="mr-1 inline h-3.5 w-3.5" />{t.answered ? 'Mark unanswered' : 'Mark answered'}</button>
            <button type="button" className="rounded-full bg-cream px-3 py-1.5 ring-1 ring-ink/10" disabled={busy} onClick={() => flag({ pinned: !t.pinned })}><Pin className="mr-1 inline h-3.5 w-3.5" />{t.pinned ? 'Unpin' : 'Pin'}</button>
            <button type="button" className="rounded-full bg-cream px-3 py-1.5 ring-1 ring-ink/10" disabled={busy} onClick={() => flag({ locked: !t.locked })}>{t.locked ? <Unlock className="mr-1 inline h-3.5 w-3.5" /> : <Lock className="mr-1 inline h-3.5 w-3.5" />}{t.locked ? 'Unlock' : 'Lock (no more replies)'}</button>
            <button type="button" className="rounded-full bg-cream px-3 py-1.5 text-red-700 ring-1 ring-ink/10" disabled={busy} onClick={() => flag({ hidden: !t.hidden })}>{t.hidden ? <Eye className="mr-1 inline h-3.5 w-3.5" /> : <EyeOff className="mr-1 inline h-3.5 w-3.5" />}{t.hidden ? 'Show to students' : 'Hide from students'}</button>
          </div>
        </article>
        <ul className="space-y-2">
          {open.posts.map((p) => (
            <li key={p.id} className={`rounded-2xl border p-4 ${p.hidden ? 'border-red-200 bg-red-50/50 opacity-70' : p.byStaff ? 'border-shonar/30 bg-mint/50' : 'border-ink/10 bg-white'}`}>
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs text-ink/60"><b className="text-ink">{p.author}</b>{p.byStaff && ' · staff'} · {fmtDateTime(p.createdAt)}{p.hidden && ' · hidden'}</p>
                <button type="button" className="text-xs text-ink/60 underline" disabled={busy} onClick={() => act(() => staffApi(`/api/lms/admin/discussion/${t.id}/posts/${p.id}`, { method: 'PATCH', body: { hidden: !p.hidden } }))}>{p.hidden ? 'Show' : 'Hide'}</button>
              </div>
              <p className="mt-1 whitespace-pre-line text-sm">{p.body}</p>
            </li>
          ))}
        </ul>
        <div className="rounded-2xl border border-ink/10 bg-white p-4">
          <label className="text-sm font-semibold" htmlFor="staff-reply">Your answer</label>
          <textarea id="staff-reply" className="form-field mt-1 min-h-28" maxLength={3000} value={reply} onChange={(e) => setReply(e.target.value)} placeholder="Answer in Bangla or English." />
          <div className="mt-2 flex justify-end">
            <button type="button" className="brand-button-green px-5 py-2 text-sm" disabled={busy || reply.trim().length < 2} onClick={() => act(async () => { await staffApi(`/api/lms/admin/discussion/${t.id}/posts`, { method: 'POST', body: { body: reply } }); setReply(''); })}>
              <Send className="h-4 w-4" aria-hidden="true" /> Post answer
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="inline-flex rounded-full bg-cream p-1 ring-1 ring-ink/10" role="tablist">
        {(['unanswered', 'all', 'hidden'] as const).map((f) => (
          <button key={f} type="button" role="tab" aria-selected={filter === f} onClick={() => setFilter(f)} className={`rounded-full px-4 py-1.5 text-sm font-semibold ${filter === f ? 'bg-shonar text-white' : 'text-ink/70'}`}>
            {f === 'unanswered' ? 'Waiting for an answer' : f === 'all' ? 'All questions' : 'Hidden'}
          </button>
        ))}
      </div>
      {error && <p role="alert" className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      {threads.length === 0 ? (
        <div className="rounded-2xl bg-cream p-10 text-center text-ink/60"><MessageSquare className="mx-auto mb-2 h-8 w-8 text-ink/30" aria-hidden="true" />{filter === 'unanswered' ? 'No questions waiting — all answered.' : 'No questions here.'}</div>
      ) : (
        <ul className="space-y-2">
          {threads.map((t) => (
            <li key={t.id}>
              <button type="button" onClick={() => openThread(t.id)} className="flex w-full flex-col gap-1 rounded-2xl border border-ink/10 bg-white p-4 text-left hover:border-shonar/40 sm:flex-row sm:items-center">
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-2 font-semibold">{t.pinned && <Pin className="h-4 w-4 text-sunrise-deep" aria-label="Pinned" />}{t.title}{t.locked && <Lock className="h-3.5 w-3.5 text-ink/50" aria-label="Locked" />}</span>
                  <span className="block text-xs text-ink/55">{t.courseTitle} · batch {t.batch} · {t.author} · last activity {fmtDateTime(t.lastPostAt)}</span>
                </span>
                <span className="flex items-center gap-2 text-xs">
                  <span className="rounded-full bg-cream px-2 py-0.5">{t.replies} repl{t.replies === 1 ? 'y' : 'ies'}</span>
                  {t.answered || t.staffReplied ? <span className="rounded-full bg-mint px-2 py-0.5 font-semibold text-shonar">Answered</span> : <span className="rounded-full bg-sunrise/40 px-2 py-0.5 font-semibold">Waiting</span>}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
