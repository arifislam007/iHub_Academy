import { useCallback, useEffect, useState } from 'react';
import { Bell, CalendarClock, FileText, GraduationCap, MessagesSquare, LayoutDashboard, LogOut, Phone, ShoppingBag, UserRound } from 'lucide-react';
import { HELPLINE } from '../app/lib/freeCourse';
import { api, ApiError, bn, go, SESSION_EXPIRED, type Me } from './api';
import { Login } from './Login';
import { Dashboard } from './Dashboard';
import { DayView } from './DayView';
import { QuizRunner } from './QuizRunner';
import { ResultView } from './ResultView';
import { Profile } from './Profile';
import { Shop } from './Shop';
import { Routine } from './Routine';
import { Notices } from './Notices';
import { AssignmentList, AssignmentView } from './Assignments';
import { DiscussionList, DiscussionThread } from './Discussion';
import { ReceiptView } from './ReceiptView';
import { Avatar, Spinner } from './ui';

type Route = { name: 'home' } | { name: 'day'; id: number } | { name: 'quiz'; id: number } | { name: 'result'; id: number } | { name: 'profile' } | { name: 'shop' } | { name: 'routine' } | { name: 'notices' } | { name: 'assignments' } | { name: 'assignment'; id: number } | { name: 'discussion' } | { name: 'thread'; id: number } | { name: 'receipt'; key: string };

function parseRoute(hash: string): Route {
  const m = hash.match(/^#\/(day|quiz|result)\/(\d+)$/);
  if (m) return { name: m[1] as 'day' | 'quiz' | 'result', id: Number(m[2]) };
  if (hash === '#/profile') return { name: 'profile' };
  if (hash === '#/routine') return { name: 'routine' };
  if (hash === '#/notices') return { name: 'notices' };
  if (hash === '#/assignments') return { name: 'assignments' };
  if (hash === '#/discussion') return { name: 'discussion' };
  const a = hash.match(/^#\/assignment\/(\d+)$/);
  if (a) return { name: 'assignment', id: Number(a[1]) };
  const t = hash.match(/^#\/discussion\/(\d+)$/);
  if (t) return { name: 'thread', id: Number(t[1]) };
  const rc = hash.match(/^#\/receipt\/([of]\d{1,9})$/);
  if (rc) return { name: 'receipt', key: rc[1] };
  if (hash.split('?')[0] === '#/shop') return { name: 'shop' };
  return { name: 'home' };
}

const NAV = [
  { href: '#/', label: 'ড্যাশবোর্ড', icon: LayoutDashboard, match: (r: Route) => r.name === 'home' || r.name === 'day' || r.name === 'result' },
  { href: '#/assignments', label: 'অ্যাসাইনমেন্ট', icon: FileText, match: (r: Route) => r.name === 'assignments' || r.name === 'assignment', desktopOnly: true },
  { href: '#/discussion', label: 'প্রশ্ন ও আলোচনা', icon: MessagesSquare, match: (r: Route) => r.name === 'discussion' || r.name === 'thread', desktopOnly: true },
  { href: '#/notices', label: 'নোটিশ', icon: Bell, match: (r: Route) => r.name === 'notices', desktopOnly: true },
  { href: '#/routine', label: 'ক্লাস রুটিন', short: 'রুটিন', icon: CalendarClock, match: (r: Route) => r.name === 'routine' },
  { href: '#/shop', label: 'আরও কোর্স', short: 'কোর্স', icon: ShoppingBag, match: (r: Route) => r.name === 'shop' },
  { href: '#/profile', label: 'প্রোফাইল ও ফলাফল', short: 'প্রোফাইল', icon: UserRound, match: (r: Route) => r.name === 'profile' || r.name === 'receipt' },
];


export function LmsApp() {
  const [route, setRoute] = useState<Route>(() => parseRoute(window.location.hash));
  const [status, setStatus] = useState<'loading' | 'login' | 'ready' | 'error'>('loading');
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState('');

  const loadMe = useCallback(async () => {
    try {
      const data = await api<Me>('/me');
      setMe(data);
      setStatus('ready');
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setStatus('login');
      } else {
        setError(err instanceof Error ? err.message : 'লোড করা যায়নি।');
        setStatus('error');
      }
    }
  }, []);

  useEffect(() => {
    loadMe();
    const onHash = () => {
      setRoute(parseRoute(window.location.hash));
      window.scrollTo(0, 0);
    };
    const onExpired = () => {
      setMe(null);
      setStatus('login');
    };
    window.addEventListener('hashchange', onHash);
    window.addEventListener(SESSION_EXPIRED, onExpired);
    document.title = 'লার্নিং পোর্টাল | Sombhabona iHub';
    return () => {
      window.removeEventListener('hashchange', onHash);
      window.removeEventListener(SESSION_EXPIRED, onExpired);
    };
  }, [loadMe]);

  // Refresh course data whenever the student comes back to the dashboard or profile
  useEffect(() => {
    if (status === 'ready' && (route.name === 'home' || route.name === 'profile')) loadMe();
  }, [route.name]); // eslint-disable-line react-hooks/exhaustive-deps

  const logout = async () => {
    await api('/logout', { method: 'POST' }).catch(() => {});
    setMe(null);
    setStatus('login');
    go('#/');
  };

  if (status === 'loading') {
    return (
      <div className="font-bangla flex min-h-screen items-center justify-center bg-cream">
        <Spinner />
      </div>
    );
  }

  if (status === 'login') {
    return <Login onSuccess={() => { setStatus('loading'); loadMe(); }} />;
  }

  if (status === 'error' || !me) {
    return (
      <div className="font-bangla flex min-h-screen flex-col items-center justify-center gap-4 bg-cream p-6 text-center">
        <p className="text-ink/80">{error}</p>
        <button type="button" className="brand-button-green" onClick={() => { setStatus('loading'); loadMe(); }}>
          আবার চেষ্টা করুন
        </button>
      </div>
    );
  }

  const unread = me.notices?.unread ?? 0;

  // During a quiz: no menus, so nothing pulls the student away by accident
  const focusMode = route.name === 'quiz';

  return (
    <div className="font-bangla min-h-screen bg-cream text-ink lg:flex">
      {!focusMode && (
        <aside className="sticky top-0 hidden h-screen w-72 shrink-0 flex-col border-r border-ink/10 bg-white lg:flex">
          <a href="#/" className="flex items-center gap-3 px-6 py-6">
            <span className="icon-tile h-11 w-11 bg-shonar text-white">
              <GraduationCap className="h-6 w-6" aria-hidden="true" />
            </span>
            <span>
              <span className="block text-lg font-bold leading-tight text-ink">লার্নিং পোর্টাল</span>
              <span className="block text-xs text-ink/60">সম্ভাবনা ইনোভেশন হাব</span>
            </span>
          </a>

          <div className="mx-4 flex items-center gap-3 rounded-2xl bg-mint p-3">
            <Avatar name={me.student.name} photoUrl={me.student.photoUrl} />
            <span className="min-w-0">
              <span className="block truncate font-semibold">{me.student.name}</span>
              <span className="block truncate text-xs text-ink/60">{me.student.email || me.student.phone}</span>
            </span>
          </div>

          <nav className="mt-6 flex-1 space-y-1 px-4" aria-label="মেনু">
            {NAV.map((n) => {
              const active = n.match(route);
              return (
                <a
                  key={n.href}
                  href={n.href}
                  aria-current={active ? 'page' : undefined}
                  className={`flex items-center gap-3 rounded-xl px-4 py-3 font-semibold transition-colors ${active ? 'bg-shonar text-white shadow-md' : 'text-ink/70 hover:bg-mint hover:text-ink'}`}
                >
                  <n.icon className="h-5 w-5" aria-hidden="true" />
                  {n.label}
                  {n.href === '#/notices' && unread > 0 && <span className={`ml-auto rounded-full px-2 py-0.5 text-xs font-bold ${active ? 'bg-white text-shonar' : 'bg-sunrise text-ink'}`}>{bn(unread)}</span>}
                </a>
              );
            })}
          </nav>

          <div className="space-y-3 p-4">
            <a href={`tel:${HELPLINE}`} className="flex items-center gap-3 rounded-xl border border-ink/10 px-4 py-3 text-sm hover:border-shonar">
              <Phone className="h-4 w-4 text-shonar" aria-hidden="true" />
              <span>
                <span className="block text-xs text-ink/60">সাহায্য দরকার?</span>
                <span className="font-semibold">{HELPLINE}</span>
              </span>
            </a>
            <button type="button" onClick={logout} className="flex w-full items-center gap-3 rounded-xl px-4 py-3 font-semibold text-ink/70 hover:bg-red-50 hover:text-red-700">
              <LogOut className="h-5 w-5" aria-hidden="true" />
              লগআউট
            </button>
          </div>
        </aside>
      )}

      <div className="min-w-0 flex-1">
        {/* Phone header (and the slim header shown on every screen during a quiz) */}
        <header className={`sticky top-0 z-30 border-b border-ink/10 bg-white/95 backdrop-blur ${focusMode ? '' : 'lg:hidden'}`}>
          <div className="flex h-14 items-center justify-between gap-3 px-4 sm:px-6 lg:h-16 lg:px-10">
            <span className="flex min-w-0 items-center gap-2 font-bold text-shonar">
              <GraduationCap className="h-6 w-6 shrink-0" aria-hidden="true" />
              <span className="truncate">লার্নিং পোর্টাল</span>
            </span>
            {focusMode ? (
              <span className="truncate text-sm text-ink/60">{me.student.name}</span>
            ) : (
              <span className="flex items-center gap-2">
                <a href="#/notices" className="relative rounded-full p-2 text-ink/70 hover:bg-mint" aria-label={unread ? `নোটিশ — ${bn(unread)}টি নতুন` : 'নোটিশ'}>
                  <Bell className="h-5 w-5" aria-hidden="true" />
                  {unread > 0 && <span className="absolute -right-0.5 -top-0.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-red-600 px-1 text-[0.65rem] font-bold text-white">{bn(unread)}</span>}
                </a>
                <a href="#/profile" aria-label="প্রোফাইল">
                  <Avatar name={me.student.name} photoUrl={me.student.photoUrl} size="h-9 w-9" text="text-sm" />
                </a>
              </span>
            )}
          </div>
        </header>

        <main className={`mx-auto w-full max-w-[1440px] px-4 py-5 sm:px-6 lg:px-10 lg:py-8 ${focusMode ? 'pb-10' : 'pb-28 lg:pb-10'}`}>
          {route.name === 'home' && <Dashboard me={me} onChanged={loadMe} />}
          {route.name === 'day' && <DayView key={route.id} moduleId={route.id} me={me} />}
          {route.name === 'quiz' && <QuizRunner attemptId={route.id} me={me} />}
          {route.name === 'result' && <ResultView attemptId={route.id} me={me} />}
          {route.name === 'profile' && <Profile me={me} onLogout={logout} onChanged={loadMe} />}
          {route.name === 'shop' && <Shop onEnrolled={loadMe} />}
          {route.name === 'routine' && <Routine />}
          {route.name === 'notices' && <Notices onRead={loadMe} />}
          {route.name === 'assignments' && <AssignmentList />}
          {route.name === 'assignment' && <AssignmentView key={route.id} id={route.id} />}
          {route.name === 'discussion' && <DiscussionList />}
          {route.name === 'thread' && <DiscussionThread key={route.id} id={route.id} />}
          {route.name === 'receipt' && <ReceiptView key={route.key} receiptKey={route.key} />}
        </main>
      </div>

      {/* Phone bottom tab bar */}
      {!focusMode && (
        <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-ink/10 bg-white/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden" aria-label="মেনু">
          <div className="grid grid-cols-5">
            {NAV.filter((n) => !n.desktopOnly).map((n) => {
              const active = n.match(route);
              return (
                <a key={n.href} href={n.href} aria-current={active ? 'page' : undefined} className={`flex flex-col items-center gap-1 py-2.5 text-xs font-semibold ${active ? 'text-shonar' : 'text-ink/60'}`}>
                  <span className={`flex h-8 w-14 items-center justify-center rounded-full ${active ? 'bg-mint' : ''}`}>
                    <n.icon className="h-5 w-5" aria-hidden="true" />
                  </span>
                  {n.short || n.label}
                </a>
              );
            })}
            <button type="button" onClick={logout} className="flex flex-col items-center gap-1 py-2.5 text-xs font-semibold text-ink/60">
              <span className="flex h-8 w-14 items-center justify-center rounded-full">
                <LogOut className="h-5 w-5" aria-hidden="true" />
              </span>
              লগআউট
            </button>
          </div>
        </nav>
      )}
    </div>
  );
}
