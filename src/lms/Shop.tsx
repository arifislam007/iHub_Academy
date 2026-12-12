import { useEffect, useState } from 'react';
import { CheckCircle2, Loader2, ShoppingBag } from 'lucide-react';
import { hashParams } from '../app/lib/freeCourse';
import { BuyDialog, CourseCard, OrderResultView, type SaleCourse } from '../app/components/OnlineCourses';
import { api, ApiError, bn } from './api';
import { Spinner } from './ui';

/** More courses for a logged-in student: buy with the same login, enrolled after payment. */
export function Shop({ onEnrolled }: { onEnrolled: () => void }) {
  const [courses, setCourses] = useState<SaleCourse[] | null>(null);
  const [error, setError] = useState('');
  const busy: string | null = null; // buying happens in the dialog
  const [token, setToken] = useState(() => hashParams(window.location.hash).get('order'));

  const load = () =>
    api<{ courses: SaleCourse[] }>('/shop')
      .then((r) => setCourses(r.courses))
      .catch((e) => setError(e instanceof ApiError ? e.message : 'লোড করা যায়নি।'));

  useEffect(() => {
    load();
  }, []);

  useEffect(() => {
    if (token) onEnrolled(); // refresh the dashboard behind the result
  }, [token]); // eslint-disable-line react-hooks/exhaustive-deps

  const [buying, setBuying] = useState<SaleCourse | null>(null);
  const buy = (c: SaleCourse) => setBuying(c);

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

  return (
    <div className="space-y-6">
      <div>
        <h1 className="flex items-center gap-3 text-2xl font-bold sm:text-3xl"><ShoppingBag className="h-7 w-7 text-shonar" aria-hidden="true" /> আরও কোর্স</h1>
        <p className="mt-2 text-ink/70">একই লগইনে আরও কোর্সে ভর্তি হোন। পেমেন্টের পরই কোর্সটি ড্যাশবোর্ডে চলে আসবে, আর কোর্স শেষে সার্টিফিকেট পাবেন (ফি-র মধ্যে অন্তর্ভুক্ত)।</p>
      </div>
      {error && <p role="alert" className="rounded-2xl bg-red-50 p-4 text-red-800">{error}</p>}
      {!courses && !error && <Spinner />}
      {courses && !courses.length && <p className="surface-card p-8 text-center text-ink/70">এই মুহূর্তে নতুন কোনো কোর্সে ভর্তি চলছে না।</p>}
      {courses && courses.length > 0 && (
        <div className="grid gap-5 md:grid-cols-2 2xl:grid-cols-3">
          {courses.map((c) => (
            <CourseCard
              key={c.slug}
              course={c}
              onBuy={() => buy(c)}
              action={
                c.enrolled ? (
                  <span className="pill bg-mint text-shonar"><CheckCircle2 className="h-4 w-4" aria-hidden="true" /> ভর্তি আছেন</span>
                ) : (
                  <button type="button" className="brand-button-primary px-6" onClick={() => buy(c)} disabled={busy !== null}>
                    {busy === c.slug && <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />}
                    {c.price > 0 ? 'ভর্তি হোন' : 'ফ্রি ভর্তি'}
                  </button>
                )
              }
            />
          ))}
        </div>
      )}
      {courses && courses.length > 0 && <p className="text-xs text-ink/50">মোট {bn(courses.length)}টি কোর্স</p>}
      {buying && (
        <BuyDialog
          portal
          course={buying}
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
