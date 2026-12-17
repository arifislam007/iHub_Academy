import { useCallback, useEffect, useState } from 'react';
import { ArrowRight, CheckCircle2, Clock, Gift, Phone, ShoppingBag } from 'lucide-react';
import { HELPLINE, hashParams } from '../app/lib/freeCourse';
import { BuyDialog, CourseCard, OrderResultView, taka, type SaleCourse } from '../app/components/OnlineCourses';
import { api, ApiError, bn } from './api';
import { Spinner } from './ui';

/** All published courses for the logged-in student (shared by "আরও কোর্স" and the profile). */
export function useCourseCatalog() {
  const [courses, setCourses] = useState<SaleCourse[] | null>(null);
  const [onlinePayment, setOnlinePayment] = useState(true);
  const [error, setError] = useState('');
  const load = useCallback(
    () =>
      api<{ courses: SaleCourse[]; onlinePayment: boolean }>('/shop')
        .then((r) => {
          setCourses(r.courses);
          setOnlinePayment(r.onlinePayment !== false);
        })
        .catch((e) => setError(e instanceof ApiError ? e.message : 'লোড করা যায়নি।')),
    []
  );
  useEffect(() => {
    load();
  }, [load]);
  return { courses, onlinePayment, error, load };
}

/** Status pill / button for one course. */
function CourseAction({ course: c, onBuy, compact = false }: { course: SaleCourse; onBuy: () => void; compact?: boolean }) {
  const size = compact ? 'px-4 py-2 text-sm' : 'px-6';
  if (c.enrolled) return <span className="pill shrink-0 bg-mint text-shonar"><CheckCircle2 className="h-4 w-4" aria-hidden="true" /> ভর্তি আছেন</span>;
  if (c.cashDue) return <span className="pill shrink-0 bg-sunrise/40 text-ink"><Clock className="h-4 w-4" aria-hidden="true" /> রেজিস্ট্রেশন হয়েছে</span>;
  if (c.availability === 'buy' || !c.availability) {
    return compact ? (
      <a href="#/shop" className={`brand-button-primary shrink-0 ${size}`}>ভর্তি হোন</a>
    ) : (
      <button type="button" className={`brand-button-primary shrink-0 ${size}`} onClick={onBuy}>{c.price > 0 ? 'ভর্তি হোন' : 'ফ্রি ভর্তি'}</button>
    );
  }
  if (c.availability === 'free-course') {
    return <a href="/free-computer" target="_blank" rel="noreferrer" className={`brand-button-primary shrink-0 ${size}`}>রেজিস্ট্রেশন <ArrowRight className="h-4 w-4" aria-hidden="true" /></a>;
  }
  return <a href={`tel:${HELPLINE}`} className={`brand-button-secondary shrink-0 ${size}`}><Phone className="h-4 w-4" aria-hidden="true" /> {compact ? 'কল করুন' : 'ভর্তির জন্য কল করুন'}</a>;
}

const statusNote = (c: SaleCourse) =>
  c.enrolled ? null : c.cashDue ? `সেন্টারে ৳${bn(c.cashDue.amount.toLocaleString('en-US'))} ফি দিলেই ভর্তি নিশ্চিত · রেজিস্ট্রেশন নম্বর ${c.cashDue.orderId}` : c.availability === 'free-course' ? 'ফ্রি কোর্স — মূল ওয়েবসাইটে রেজিস্ট্রেশন' : c.availability === 'closed' ? 'এই মুহূর্তে অনলাইনে ভর্তি বন্ধ' : null;

/** More courses: every published course; the ones open for admission can be bought with the same login. */
export function Shop({ onEnrolled }: { onEnrolled: () => void }) {
  const { courses, onlinePayment, error, load } = useCourseCatalog();
  const [token, setToken] = useState(() => hashParams(window.location.hash).get('order'));
  const [buying, setBuying] = useState<SaleCourse | null>(null);

  useEffect(() => {
    if (token) onEnrolled(); // refresh the dashboard behind the result
  }, [token]); // eslint-disable-line react-hooks/exhaustive-deps

  if (token) {
    return (
      <OrderResultView
        token={token}
        portal
        onBack={() => {
          window.history.replaceState(null, '', '#/shop');
          setToken(null);
          load();
        }}
      />
    );
  }

  const open = courses?.filter((c) => c.availability === 'buy' && !c.enrolled).length ?? 0;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="flex items-center gap-3 text-2xl font-bold sm:text-3xl"><ShoppingBag className="h-7 w-7 text-shonar" aria-hidden="true" /> আরও কোর্স</h1>
        <p className="mt-2 text-ink/70">আমাদের সব কোর্স। যেগুলোতে অনলাইনে ভর্তি চলছে, একই লগইনে এখনই ভর্তি হোন — পেমেন্টের পরই কোর্সটি ড্যাশবোর্ডে চলে আসবে।</p>
      </div>
      {error && <p role="alert" className="rounded-2xl bg-red-50 p-4 text-red-800">{error}</p>}
      {!courses && !error && <Spinner />}
      {courses && !courses.length && <p className="surface-card p-8 text-center text-ink/70">এখনো কোনো কোর্স প্রকাশ করা হয়নি।</p>}
      {courses && courses.length > 0 && (
        <div className="grid gap-5 md:grid-cols-2 2xl:grid-cols-3">
          {courses.map((c) =>
            c.availability === 'free-course' ? (
              <article key={c.slug} className="flex flex-col rounded-[2rem] bg-shonar p-6 text-white shadow-[0_24px_60px_-40px_rgba(11,110,79,0.9)]">
                <span className="flex w-fit items-center gap-1.5 rounded-full bg-sunrise px-3 py-1 text-sm font-bold text-ink"><Gift className="h-4 w-4" aria-hidden="true" /> ফ্রি কোর্স</span>
                <h2 className="mt-4 text-xl font-bold leading-snug">{c.titleBn}</h2>
                <p className="text-sm text-white/75">{c.title}</p>
                <p className="mt-3 text-white/85">শুধু ভর্তি ফি দিয়ে {c.days ? `${bn(c.days)} দিনের` : ''} হাতে-কলমে কম্পিউটার প্রশিক্ষণ। সীমিত আসন।</p>
                <div className="mt-auto flex justify-end pt-6"><CourseAction course={c} onBuy={() => {}} /></div>
              </article>
            ) : (
              <div key={c.slug} className="flex flex-col">
                <CourseCard course={c} onBuy={() => setBuying(c)} action={<CourseAction course={c} onBuy={() => setBuying(c)} />} />
                {statusNote(c) && <p className="mt-2 px-4 text-xs text-ink/55">{statusNote(c)}</p>}
              </div>
            )
          )}
        </div>
      )}
      {courses && courses.length > 0 && (
        <p className="text-xs text-ink/50">মোট {bn(courses.length)}টি কোর্স{open ? ` · এখন অনলাইনে ভর্তি চলছে ${bn(open)}টিতে` : ''}</p>
      )}
      {buying && (
        <BuyDialog
          portal
          course={buying}
          onlinePayment={onlinePayment}
          onClose={() => setBuying(null)}
          onDone={(t) => {
            setBuying(null);
            window.history.replaceState(null, '', `#/shop?order=${t}`);
            setToken(t);
          }}
        />
      )}
    </div>
  );
}

/** Profile: every course in one compact list, with what the student can do for each. */
export function AllCoursesList() {
  const { courses, error } = useCourseCatalog();
  return (
    <section className="surface-card overflow-hidden">
      <div className="flex items-center justify-between gap-3 border-b border-ink/10 p-6">
        <h2 className="flex items-center gap-2 text-xl font-bold"><ShoppingBag className="h-5 w-5 text-shonar" aria-hidden="true" /> সব কোর্স</h2>
        <a href="#/shop" className="text-sm font-semibold text-shonar underline">বিস্তারিত দেখুন</a>
      </div>
      {error && <p role="alert" className="m-6 rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p>}
      {!courses && !error && <div className="p-6"><Spinner /></div>}
      {courses && courses.length === 0 && <p className="p-6 text-center text-ink/60">এখনো কোনো কোর্স প্রকাশ করা হয়নি।</p>}
      {courses && courses.length > 0 && (
        <ul className="divide-y divide-ink/5">
          {courses.map((c) => (
            <li key={c.slug} className="flex flex-col gap-3 px-6 py-4 sm:flex-row sm:items-center">
              <div className="min-w-0 flex-1">
                <p className="font-semibold">{c.titleBn}</p>
                <p className="text-xs text-ink/60">
                  {c.days ? `${bn(c.days)} দিন · ` : ''}
                  {c.availability === 'free-course' ? 'ফ্রি (শুধু ভর্তি ফি)' : taka(c.price)}
                  {statusNote(c) ? ` · ${statusNote(c)}` : ''}
                </p>
              </div>
              <CourseAction course={c} onBuy={() => {}} compact />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
