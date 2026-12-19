import { Award, Bell, BookOpen, CalendarClock, FileText, MessagesSquare, Pin, CheckCircle2, Clock, ExternalLink, GraduationCap, ShoppingBag, UserRound } from 'lucide-react';
import { bn, type Me } from './api';
import { Avatar, greeting } from './ui';
import { bdDate, bnDayLabel, ClassRow } from './Routine';
import { bnDateTime12 } from './Assignments';

const bnDayShort = (iso: string) => { const d = new Date(new Date(iso).getTime() + 6 * 3600e3); return `${bn(d.getUTCDate())}/${bn(d.getUTCMonth() + 1)}`; };

const BN_MONTHS = ['জানুয়ারি', 'ফেব্রুয়ারি', 'মার্চ', 'এপ্রিল', 'মে', 'জুন', 'জুলাই', 'আগস্ট', 'সেপ্টেম্বর', 'অক্টোবর', 'নভেম্বর', 'ডিসেম্বর'];
const bnDay = (iso: string) => {
  const d = new Date(iso);
  return `${bn(d.getDate())} ${BN_MONTHS[d.getMonth()]} ${bn(d.getFullYear())}`;
};

export const certificateUrl = (no: string) => `/certificate/certificate.html?no=${encodeURIComponent(no)}`;

/** Top of the dashboard: who is logged in, every course with its progress, certificates earned. */
export function LearningOverview({ me }: { me: Me }) {
  const ongoing = me.enrollments.filter((e) => !e.summary?.completed);
  const finished = me.enrollments.filter((e) => e.summary?.completed);

  return (
    <section className="space-y-5" aria-labelledby="my-learning">
      {/* Profile strip */}
      <div className="surface-card flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between sm:p-6">
        <div className="flex min-w-0 items-center gap-4">
          <Avatar name={me.student.name} photoUrl={me.student.photoUrl} size="h-16 w-16" text="text-xl" />
          <div className="min-w-0">
            <p className="text-sm text-ink/60">{greeting()},</p>
            <h1 id="my-learning" className="truncate text-2xl font-bold">{me.student.name}</h1>
            <p className="truncate text-sm text-ink/60">{me.student.email || me.student.phone}</p>
          </div>
        </div>
        <div className="flex gap-2">
          <a href="#/profile" className="brand-button-secondary flex-1 px-4 py-2.5 text-sm sm:flex-none">
            <UserRound className="h-4 w-4" aria-hidden="true" /> প্রোফাইল
          </a>
          <a href="#/shop" className="brand-button-primary flex-1 px-4 py-2.5 text-sm sm:flex-none">
            <ShoppingBag className="h-4 w-4" aria-hidden="true" /> আরও কোর্স কিনুন
          </a>
        </div>
      </div>

      {/* Cash requests waiting for the centre to confirm */}
      {(me.cashRequests ?? []).map((r) => (
        <div key={r.orderId} role="status" className="flex flex-col gap-2 rounded-[1.5rem] border border-sunrise/70 bg-sunrise/15 p-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="flex items-start gap-2">
            <Clock className="mt-0.5 h-5 w-5 shrink-0 text-ink/70" aria-hidden="true" />
            <span>
              <b>{r.course.titleBn || r.course.title}</b> — রেজিস্ট্রেশন হয়েছে। সেন্টারে ৳{bn(r.amount.toLocaleString('en-US'))} ফি পরিশোধ করলেই কোর্সটি এখানে চলে আসবে।
            </span>
          </p>
          <span className="shrink-0 font-mono text-sm text-ink/70">রেজিস্ট্রেশন নম্বর {r.orderId}</span>
        </div>
      ))}

      {/* Quick links (the phone tab bar only has room for the main pages) */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {[
          { href: '#/assignments', label: 'অ্যাসাইনমেন্ট', icon: FileText, badge: me.assignments?.todo ?? 0 },
          { href: '#/discussion', label: 'প্রশ্ন ও আলোচনা', icon: MessagesSquare, badge: 0 },
          { href: '#/routine', label: 'ক্লাস রুটিন', icon: CalendarClock, badge: 0 },
          { href: '#/notices', label: 'নোটিশ', icon: Bell, badge: me.notices?.unread ?? 0 },
        ].map((l) => (
          <a key={l.href} href={l.href} className="surface-card relative flex items-center gap-3 p-4 font-semibold hover:ring-2 hover:ring-shonar/30">
            <l.icon className="h-5 w-5 text-shonar" aria-hidden="true" />
            <span className="text-sm">{l.label}</span>
            {l.badge > 0 && <span className="absolute right-3 top-3 rounded-full bg-red-600 px-1.5 text-xs font-bold text-white">{bn(l.badge)}</span>}
          </a>
        ))}
      </div>

      {/* Assignments still to hand in */}
      {(me.assignments?.next.length ?? 0) > 0 && (
        <div className="surface-card p-5 sm:p-6">
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 className="flex items-center gap-2 text-lg font-bold"><FileText className="h-5 w-5 text-shonar" aria-hidden="true" /> জমা দেওয়া বাকি</h2>
            <a href="#/assignments" className="text-sm font-semibold text-shonar underline">সব অ্যাসাইনমেন্ট</a>
          </div>
          <ul className="space-y-2">
            {me.assignments!.next.map((a) => (
              <li key={a.id}>
                <a href={`#/assignment/${a.id}`} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-ink/10 p-3 text-sm hover:border-shonar/50">
                  <span className="min-w-0 font-semibold">{a.title} <span className="font-normal text-ink/55">· {a.courseTitleBn}</span></span>
                  {a.dueAt && <span className={`text-xs ${new Date(a.dueAt) < new Date() ? 'font-semibold text-red-700' : 'text-ink/60'}`}>শেষ সময় {bnDateTime12(a.dueAt)}</span>}
                </a>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Notice board: newest notices, unread ones highlighted */}
      {(me.notices?.latest.length ?? 0) > 0 && (
        <div className="surface-card p-5 sm:p-6">
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 className="flex items-center gap-2 text-lg font-bold">
              <Bell className="h-5 w-5 text-shonar" aria-hidden="true" /> নোটিশ
              {me.notices!.unread > 0 && <span className="rounded-full bg-red-600 px-2 py-0.5 text-xs font-bold text-white">{bn(me.notices!.unread)}টি নতুন</span>}
            </h2>
            <a href="#/notices" className="text-sm font-semibold text-shonar underline">সব নোটিশ</a>
          </div>
          <ul className="space-y-2">
            {me.notices!.latest.map((n) => (
              <li key={n.id}>
                <a href="#/notices" className={`flex items-center gap-2 rounded-xl border p-3 text-sm hover:border-shonar/50 ${n.read ? 'border-ink/10' : 'border-sunrise bg-sunrise/10 font-semibold'}`}>
                  {n.pinned && <Pin className="h-4 w-4 shrink-0 text-sunrise-deep" aria-label="পিন করা" />}
                  <span className="min-w-0 flex-1 truncate">{n.title}</span>
                  <span className="shrink-0 text-xs font-normal text-ink/55">{bnDayShort(n.publishAt)}</span>
                </a>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Next classes (from the class routine) */}
      {(me.upcomingClasses ?? []).length > 0 && (
        <div className="surface-card p-5 sm:p-6">
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 className="flex items-center gap-2 text-lg font-bold"><CalendarClock className="h-5 w-5 text-shonar" aria-hidden="true" /> আসন্ন ক্লাস</h2>
            <a href="#/routine" className="text-sm font-semibold text-shonar underline">পুরো রুটিন</a>
          </div>
          <div className="space-y-2">
            {me.upcomingClasses!.slice(0, 3).map((s) => (
              <div key={s.id}>
                <p className="mb-1 text-xs font-semibold text-ink/55">{bnDayLabel(bdDate(s.startsAt))}</p>
                <ClassRow s={s} />
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Quick counts */}
      <div className="grid grid-cols-3 gap-3">
        <Count icon={<BookOpen className="h-5 w-5" />} label="চলমান কোর্স" value={ongoing.length} />
        <Count icon={<CheckCircle2 className="h-5 w-5" />} label="সম্পন্ন কোর্স" value={finished.length} />
        <Count icon={<Award className="h-5 w-5" />} label="সার্টিফিকেট" value={me.certificates.length} />
      </div>

      <div className="grid gap-5 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        {/* Courses with progress */}
        <div className="surface-card p-5 sm:p-6">
          <h2 className="flex items-center gap-2 text-lg font-bold"><GraduationCap className="h-5 w-5 text-shonar" aria-hidden="true" /> আমার কোর্স</h2>
          {me.enrollments.length === 0 ? (
            <div className="mt-4 rounded-2xl bg-cream p-5 text-center">
              <p className="font-semibold">এখনো কোনো কোর্সে ভর্তি হননি।</p>
              <p className="mt-1 text-sm text-ink/70">পছন্দের কোর্স কিনলেই সাথে সাথে এখানে ক্লাস শুরু করতে পারবেন।</p>
              <a href="#/shop" className="brand-button-primary mt-4 px-5 py-2.5 text-sm">কোর্স দেখুন</a>
            </div>
          ) : (
            <ul className="mt-4 space-y-3">
              {[...ongoing, ...finished].map((e) => {
                const s = e.summary;
                const done = Boolean(s?.completed);
                return (
                  <li key={e.enrollmentId}>
                    <a
                      href={`#course-${e.enrollmentId}`}
                      onClick={(ev) => {
                        ev.preventDefault();
                        document.getElementById(`course-${e.enrollmentId}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                      }}
                      className="block rounded-2xl border border-ink/10 p-4 transition-colors hover:border-shonar/50 hover:bg-mint/40"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                          <p className="truncate font-semibold">{e.course.titleBn}</p>
                          <p className="text-xs text-ink/60">ব্যাচ {bn(e.batch)}</p>
                        </div>
                        <span className={`shrink-0 rounded-full px-2.5 py-0.5 text-xs font-bold ${done ? 'bg-shonar text-white' : 'bg-sunrise/30 text-ink'}`}>
                          {done ? 'সম্পন্ন' : 'চলমান'}
                        </span>
                      </div>
                      <div className="mt-3 flex items-center gap-3">
                        <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-ink/10" role="progressbar" aria-valuenow={s?.percent ?? 0} aria-valuemin={0} aria-valuemax={100} aria-label={`${e.course.titleBn} অগ্রগতি`}>
                          <div className={`h-full rounded-full ${done ? 'bg-shonar' : 'bg-sunrise'}`} style={{ width: `${done ? 100 : s?.percent ?? 0}%` }} />
                        </div>
                        <span className="w-12 text-right text-sm font-bold text-shonar">{bn(done ? 100 : s?.percent ?? 0)}%</span>
                      </div>
                      {s && (
                        <p className="mt-2 text-xs text-ink/60">
                          ক্লাসের কাজ {bn(s.itemsDone)}/{bn(s.itemsTotal)} · কুইজ {bn(s.quizzesDone)}/{bn(s.quizzesTotal)}
                          {(() => {
                            const att = me.attendance?.find((a) => a.enrollmentId === e.enrollmentId)?.summary;
                            return att && att.percent !== null ? <> · উপস্থিতি <b className={att.percent >= 75 ? 'text-shonar' : 'text-red-700'}>{bn(att.percent)}%</b></> : null;
                          })()}
                        </p>
                      )}
                    </a>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Certificates */}
        <div className="surface-card p-5 sm:p-6">
          <h2 className="flex items-center gap-2 text-lg font-bold"><Award className="h-5 w-5 text-shonar" aria-hidden="true" /> অর্জিত সার্টিফিকেট</h2>
          {me.certificates.length === 0 ? (
            <p className="mt-4 rounded-2xl bg-cream p-5 text-sm text-ink/70">কোর্স শেষ করে ট্রেইনারের অনুমোদন পেলে সার্টিফিকেট এখানে দেখা যাবে।</p>
          ) : (
            <ul className="mt-4 space-y-3">
              {me.certificates.map((c) => (
                <li key={c.certificateNo} className="rounded-2xl border border-sunrise/60 bg-gradient-to-r from-sunrise/20 to-transparent p-4">
                  <p className="font-semibold">{c.course.titleBn || c.course.title}</p>
                  <p className="text-xs text-ink/60">নম্বর {c.certificateNo} · {bnDay(c.issuedAt)}</p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <a className="brand-button-green px-4 py-2 text-xs" href={certificateUrl(c.certificateNo)} target="_blank" rel="noreferrer">
                      সার্টিফিকেট দেখুন
                    </a>
                    <a className="brand-button-secondary px-4 py-2 text-xs" href={`/#verify?no=${encodeURIComponent(c.certificateNo)}`} target="_blank" rel="noreferrer">
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" /> যাচাই লিংক
                    </a>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}

function Count({ icon, label, value }: { icon: React.ReactNode; label: string; value: number }) {
  return (
    <div className="surface-card flex flex-col items-center gap-1 p-4 text-center sm:flex-row sm:gap-3 sm:text-left">
      <span className="icon-tile h-10 w-10 text-shonar" aria-hidden="true">{icon}</span>
      <span>
        <span className="block text-2xl font-bold">{bn(value)}</span>
        <span className="block text-xs text-ink/60">{label}</span>
      </span>
    </div>
  );
}
