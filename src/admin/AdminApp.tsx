import { useCallback, useEffect, useState } from 'react';
import {
  AtSign, BookCopy, CalendarClock, CalendarDays, ClipboardCheck, Wallet, Bell, FileText, MessagesSquare, Contact, BarChart3, Globe, Megaphone, TicketPercent, CalendarRange, ClipboardList, GraduationCap, KeyRound, LayoutDashboard, LogOut, Mail, Menu, Presentation, ShieldCheck, Users, X,
} from 'lucide-react';
import { staffApi, STAFF_EXPIRED, type Role, type StaffUser } from './api';
import { StaffLogin } from './Login';
import { Dashboard } from './pages/Dashboard';
import { Registrations } from './pages/Registrations';
import { Batches } from './pages/Batches';
import { LmsAdmin } from './pages/LmsAdmin';
import { Materials } from './pages/Materials';
import { Courses } from './pages/Courses';
import { Campaigns } from './pages/Campaigns';
import { Coupons } from './pages/Coupons';
import { Contacts } from './pages/Contacts';
import { StaffUsers } from './pages/StaffUsers';
import { Account } from './pages/Account';
import { EmailSettings } from './pages/EmailSettings';
import { Routine } from './pages/Routine';
import { Attendance } from './pages/Attendance';
import { Notices } from './pages/Notices';
import { Dues } from './pages/Dues';
import { Assignments } from './pages/Assignments';
import { Discussion } from './pages/Discussion';
import { Students } from './pages/Students';
import { Reports } from './pages/Reports';
import { SiteSettings } from './pages/SiteSettings';
import { StaffAvatar } from './pages/StaffUsers';

type PageId = 'campaigns' | 'coupons' | 'dashboard' | 'batches' | 'registrations' | 'courses' | 'materials' | 'schedule' | 'students' | 'routine' | 'attendance' | 'notices' | 'dues' | 'assignments' | 'discussion' | 'people' | 'reports' | 'site' | 'contacts' | 'staff' | 'email' | 'account';

const PAGES: { id: PageId; label: string; title: string; hint: string; icon: typeof LayoutDashboard; roles: Role[]; group: string }[] = [
  { id: 'dashboard', label: 'Dashboard', title: 'Dashboard', hint: 'Today at a glance', icon: LayoutDashboard, roles: ['admin', 'trainer', 'accounts'], group: '' },
  { id: 'batches', label: 'Batches', title: 'Batches', hint: 'Batches of each course: dates, seats, admission and which batch new students join', icon: CalendarRange, roles: ['admin'], group: 'Admissions' },
  { id: 'dues', label: 'Dues', title: 'Dues — money to collect', hint: 'Pay-at-centre registrations, unpaid free-course fees and online payments that did not finish', icon: Wallet, roles: ['admin', 'accounts'], group: 'Admissions' },
  { id: 'registrations', label: 'Registrations', title: 'Registrations & payments', hint: 'Every sign-up from every course and batch — filter by course, batch and date; new ones appear automatically', icon: ClipboardList, roles: ['admin', 'accounts'], group: 'Admissions' },
  { id: 'people', label: 'All students', title: 'All students', hint: 'Every student: search, profile, courses, payments; correct name, mobile or email; reset PIN', icon: Contact, roles: ['admin'], group: 'Admissions' },
  { id: 'courses', label: 'Courses', title: 'Courses', hint: 'Create a course, set up its days and quizzes, then add materials and students', icon: BookCopy, roles: ['admin'], group: 'Learning portal' },
  { id: 'materials', label: 'Class materials', title: 'Class materials', hint: 'Slides, videos, files, guided lab, practice and quiz questions for each day — present in class and see each student’s progress', icon: Presentation, roles: ['admin', 'trainer'], group: 'Learning portal' },
  { id: 'schedule', label: 'Days & quizzes', title: 'Days & quiz windows', hint: 'Open each day for students and set when its quiz runs', icon: CalendarDays, roles: ['admin', 'trainer'], group: 'Learning portal' },
  { id: 'routine', label: 'Class routine', title: 'Class routine', hint: 'When and where each batch has class — at the centre or online with a meeting link', icon: CalendarClock, roles: ['admin', 'trainer'], group: 'Learning portal' },
  { id: 'attendance', label: 'Attendance', title: 'Attendance', hint: 'Take attendance for a batch and see each student’s attendance', icon: ClipboardCheck, roles: ['admin', 'trainer'], group: 'Learning portal' },
  { id: 'notices', label: 'Notices', title: 'Notice board', hint: 'Announcements students see on their learning portal — for everyone, a course or a batch', icon: Bell, roles: ['admin', 'trainer'], group: 'Learning portal' },
  { id: 'assignments', label: 'Assignments', title: 'Assignments', hint: 'Set work for a course or batch, see who submitted, grade with marks and feedback', icon: FileText, roles: ['admin', 'trainer'], group: 'Learning portal' },
  { id: 'discussion', label: 'Discussion', title: 'Discussion', hint: 'Students’ questions in your courses — answer, pin, lock or hide', icon: MessagesSquare, roles: ['admin', 'trainer'], group: 'Learning portal' },
  { id: 'students', label: 'Students & results', title: 'Students & results', hint: 'Enroll, send PINs, follow progress and approve completion', icon: GraduationCap, roles: ['admin', 'trainer'], group: 'Learning portal' },
  { id: 'reports', label: 'Reports', title: 'Reports', hint: 'Money by month, course and method; enrollments; attendance by batch; trainers’ classes', icon: BarChart3, roles: ['admin', 'accounts'], group: 'Reports' },
  { id: 'campaigns', label: 'Campaigns', title: 'Campaign landing pages', hint: 'Landing pages for a course: text, banner, offer price, countdown and sections', icon: Megaphone, roles: ['admin'], group: 'Marketing' },
  { id: 'coupons', label: 'Coupons', title: 'Coupons & offers', hint: 'Discount codes: % or taka off, dates, uses and which courses or campaigns', icon: TicketPercent, roles: ['admin'], group: 'Marketing' },
  { id: 'contacts', label: 'Contact messages', title: 'Contact messages', hint: 'Messages sent from the website contact form', icon: Mail, roles: ['admin'], group: 'Website' },
  { id: 'staff', label: 'Staff accounts', title: 'Staff accounts', hint: 'Who can sign in to this portal', icon: ShieldCheck, roles: ['admin'], group: 'Settings' },
  { id: 'site', label: 'Site details', title: 'Site details', hint: 'Helpline, WhatsApp, email, address, map, social links and brochure shown on the website', icon: Globe, roles: ['admin'], group: 'Settings' },
  { id: 'email', label: 'Email (SMTP)', title: 'Email (SMTP)', hint: 'Mail server for purchase confirmations, login details and PINs sent to students', icon: AtSign, roles: ['admin'], group: 'Settings' },
  { id: 'account', label: 'My account', title: 'My account', hint: 'Change your password', icon: KeyRound, roles: ['admin', 'trainer', 'accounts'], group: 'Settings' },
];

const pageFromHash = (): PageId => {
  const id = window.location.hash.replace(/^#\/?/, '') as PageId;
  return PAGES.some((p) => p.id === id) ? id : 'dashboard';
};

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();

export function AdminApp() {
  const [user, setUser] = useState<StaffUser | null>(null);
  const [status, setStatus] = useState<'loading' | 'login' | 'ready'>('loading');
  const [page, setPage] = useState<PageId>(pageFromHash);
  const [menuOpen, setMenuOpen] = useState(false);

  const loadMe = useCallback(async () => {
    try {
      const { user: u } = await staffApi<{ user: StaffUser }>('/api/staff/me');
      setUser(u);
      setStatus('ready');
    } catch {
      setUser(null);
      setStatus('login');
    }
  }, []);

  useEffect(() => {
    loadMe();
    const onHash = () => {
      setPage(pageFromHash());
      setMenuOpen(false);
      window.scrollTo(0, 0);
    };
    const onExpired = () => {
      setUser(null);
      setStatus('login');
    };
    window.addEventListener('hashchange', onHash);
    window.addEventListener(STAFF_EXPIRED, onExpired);
    return () => {
      window.removeEventListener('hashchange', onHash);
      window.removeEventListener(STAFF_EXPIRED, onExpired);
    };
  }, [loadMe]);

  const logout = async () => {
    await staffApi('/api/staff/logout', { method: 'POST' }).catch(() => {});
    setUser(null);
    setStatus('login');
  };

  if (status === 'loading') {
    return (
      <div className="flex min-h-screen items-center justify-center bg-cream">
        <span className="h-10 w-10 animate-spin rounded-full border-4 border-shonar/20 border-t-shonar" role="status" aria-label="Loading" />
      </div>
    );
  }
  // After signing in, load the full profile (photo, assigned courses) — the login reply has only the basics
  if (status === 'login' || !user) return <StaffLogin onSuccess={(u) => { setUser(u); setStatus('ready'); loadMe(); }} />;

  const allowed = PAGES.filter((p) => p.roles.includes(user.role));
  const current = allowed.find((p) => p.id === page) ?? allowed[0];
  const groups = [...new Set(allowed.map((p) => p.group))];

  const nav = (
    <nav className="flex-1 space-y-5 overflow-y-auto px-4" aria-label="Portal menu">
      {groups.map((g) => (
        <div key={g || 'main'}>
          {g && <p className="mb-2 px-4 text-[11px] font-bold uppercase tracking-[0.18em] text-white/40">{g}</p>}
          <div className="space-y-1">
            {allowed.filter((p) => p.group === g).map((p) => {
              const active = p.id === current.id;
              return (
                <a
                  key={p.id}
                  href={`#${p.id}`}
                  aria-current={active ? 'page' : undefined}
                  className={`flex items-center gap-3 rounded-xl px-4 py-2.5 font-semibold transition-colors ${active ? 'bg-white text-ink shadow' : 'text-white/75 hover:bg-white/10 hover:text-white'}`}
                >
                  <p.icon className={`h-5 w-5 ${active ? 'text-shonar' : ''}`} aria-hidden="true" />
                  {p.label}
                </a>
              );
            })}
          </div>
        </div>
      ))}
    </nav>
  );

  const sidebarInner = (
    <>
      <div className="flex items-center gap-3 px-6 py-6">
        <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-sunrise text-ink">
          <Users className="h-6 w-6" aria-hidden="true" />
        </span>
        <span>
          <span className="block text-lg font-bold leading-tight text-white">Staff Portal</span>
          <span className="block text-xs text-white/60">Sombhabona iHub</span>
        </span>
      </div>
      {nav}
      <div className="space-y-2 p-4">
        <div className="flex items-center gap-3 rounded-2xl bg-white/10 p-3">
          {user.photoUrl ? (
            <StaffAvatar name={user.name} photoUrl={user.photoUrl} size="h-10 w-10" />
          ) : (
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-sunrise font-bold text-ink">{initials(user.name)}</span>
          )}
          <span className="min-w-0">
            <span className="block truncate font-semibold text-white">{user.name}</span>
            <span className="block text-xs text-white/60"><span className="capitalize">{user.role}</span> · @{user.username}</span>
          </span>
        </div>
        <button type="button" onClick={logout} className="flex w-full items-center gap-3 rounded-xl px-4 py-2.5 font-semibold text-white/75 hover:bg-white/10 hover:text-white">
          <LogOut className="h-5 w-5" aria-hidden="true" />
          Sign out
        </button>
      </div>
    </>
  );

  return (
    <div className="min-h-screen bg-cream text-ink lg:flex">
      <aside className="sticky top-0 hidden h-screen w-72 shrink-0 flex-col bg-ink lg:flex">{sidebarInner}</aside>

      {/* Phone/tablet drawer */}
      {menuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden" role="dialog" aria-modal="true" aria-label="Menu">
          <button type="button" className="absolute inset-0 bg-ink/60" aria-label="Close menu" onClick={() => setMenuOpen(false)} />
          <aside className="relative flex h-full w-80 max-w-[85vw] flex-col bg-ink">
            <button type="button" className="absolute right-3 top-3 rounded-full p-2 text-white/70 hover:bg-white/10" onClick={() => setMenuOpen(false)} aria-label="Close menu">
              <X className="h-5 w-5" />
            </button>
            {sidebarInner}
          </aside>
        </div>
      )}

      <div className="min-w-0 flex-1">
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-3 border-b border-ink/10 bg-white/95 px-4 backdrop-blur sm:px-6 lg:hidden">
          <button type="button" onClick={() => setMenuOpen(true)} className="rounded-xl p-2 hover:bg-mint" aria-label="Open menu">
            <Menu className="h-6 w-6" />
          </button>
          <span className="font-bold">{current.label}</span>
          {user.photoUrl ? (
            <StaffAvatar name={user.name} photoUrl={user.photoUrl} size="h-9 w-9" />
          ) : (
            <span className="flex h-9 w-9 items-center justify-center rounded-full bg-ink text-sm font-bold text-white" aria-hidden="true">{initials(user.name)}</span>
          )}
        </header>

        <main className="mx-auto w-full max-w-[1600px] px-4 py-6 sm:px-6 lg:px-10 lg:py-8">
          <div className="mb-6">
            <h1 className="text-2xl font-bold sm:text-3xl">{current.title}</h1>
            <p className="mt-1 text-ink/60">{current.hint}</p>
          </div>
          {current.id === 'dashboard' && <Dashboard user={user} />}
          {current.id === 'batches' && <Batches />}
          {current.id === 'registrations' && <Panel><Registrations /></Panel>}
          {current.id === 'courses' && <Courses />}
          {current.id === 'materials' && <Materials />}
          {current.id === 'schedule' && <Panel><LmsAdmin view="schedule" /></Panel>}
          {current.id === 'students' && <Panel><LmsAdmin view="students" isAdmin={user.role === 'admin'} /></Panel>}
          {current.id === 'campaigns' && <Campaigns />}
          {current.id === 'coupons' && <Coupons />}
          {current.id === 'contacts' && <Contacts />}
          {current.id === 'staff' && <StaffUsers me={user} />}
          {current.id === 'email' && <EmailSettings />}
          {current.id === 'routine' && <Panel><Routine /></Panel>}
          {current.id === 'attendance' && <Panel><Attendance /></Panel>}
          {current.id === 'notices' && <Panel><Notices /></Panel>}
          {current.id === 'dues' && <Panel><Dues /></Panel>}
          {current.id === 'assignments' && <Panel><Assignments /></Panel>}
          {current.id === 'discussion' && <Panel><Discussion /></Panel>}
          {current.id === 'people' && <Panel><Students /></Panel>}
          {current.id === 'reports' && <Panel><Reports moneyOnly={user.role === 'accounts'} /></Panel>}
          {current.id === 'site' && <Panel><SiteSettings /></Panel>}
          {current.id === 'account' && <Account user={user} onChanged={loadMe} />}
        </main>
      </div>
    </div>
  );
}

function Panel({ children }: { children: React.ReactNode }) {
  return <div className="rounded-[1.75rem] border border-ink/10 bg-white p-4 shadow-[0_24px_60px_-40px_rgba(14,42,34,0.45)] sm:p-6">{children}</div>;
}
