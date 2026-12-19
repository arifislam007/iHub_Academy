import { useEffect, useState } from 'react';
import { Bell, Pin } from 'lucide-react';
import { api, ApiError, bn, type StudentNotice } from './api';
import { Spinner } from './ui';

const BN_MONTHS = ['জানুয়ারি', 'ফেব্রুয়ারি', 'মার্চ', 'এপ্রিল', 'মে', 'জুন', 'জুলাই', 'আগস্ট', 'সেপ্টেম্বর', 'অক্টোবর', 'নভেম্বর', 'ডিসেম্বর'];
export const bnDay = (iso: string) => {
  const d = new Date(new Date(iso).getTime() + 6 * 3600e3);
  return `${bn(d.getUTCDate())} ${BN_MONTHS[d.getUTCMonth()]} ${bn(d.getUTCFullYear())}`;
};

/** Notice board: everything for the student; opening the page marks them read. */
export function Notices({ onRead }: { onRead: () => void }) {
  const [notices, setNotices] = useState<StudentNotice[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api<{ notices: StudentNotice[] }>('/me/notices')
      .then((r) => {
        setNotices(r.notices);
        const unread = r.notices.filter((n) => !n.read).map((n) => n.id);
        if (unread.length) api('/me/notices/read', { method: 'POST', body: { ids: unread } }).then(onRead).catch(() => {});
      })
      .catch((e) => setError(e instanceof ApiError ? e.message : 'নোটিশ লোড করা যায়নি।'));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="space-y-6">
      <h1 className="flex items-center gap-3 text-2xl font-bold sm:text-3xl"><Bell className="h-7 w-7 text-shonar" aria-hidden="true" /> নোটিশ</h1>
      {error && <p role="alert" className="rounded-2xl bg-red-50 p-4 text-red-800">{error}</p>}
      {!notices && !error && <Spinner />}
      {notices && notices.length === 0 && <p className="surface-card p-8 text-center text-ink/70">এখনো কোনো নোটিশ নেই।</p>}
      <ul className="space-y-3">
        {notices?.map((n) => (
          <li key={n.id} className={`surface-card p-5 ${!n.read ? 'ring-2 ring-sunrise/70' : ''}`}>
            <div className="flex flex-wrap items-center gap-2">
              {n.pinned && <Pin className="h-4 w-4 text-sunrise-deep" aria-label="পিন করা" />}
              <h2 className="text-lg font-bold">{n.title}</h2>
              {!n.read && <span className="rounded-full bg-sunrise px-2 py-0.5 text-xs font-bold text-ink">নতুন</span>}
            </div>
            <p className="mt-1 text-xs text-ink/55">{bnDay(n.publishAt)}{n.courseTitle ? ` · ${n.courseTitle}${n.batch ? ` (ব্যাচ ${n.batch})` : ''}` : ''}</p>
            <p className="mt-3 whitespace-pre-line leading-7 text-ink/85">{n.body}</p>
          </li>
        ))}
      </ul>
    </div>
  );
}
