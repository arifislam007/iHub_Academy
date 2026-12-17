import { useEffect, useState } from 'react';
import { ArrowLeft, Award, BookOpen, CalendarDays, Check, Flame, Loader2, Phone, ShieldCheck, Timer } from 'lucide-react';
import { apiBase, HELPLINE, networkErrorMessage, toBn } from '../lib/freeCourse';
import { useSiteData } from '../lib/siteData';
import { BuyDialog, OrderResultView, type SaleCourse } from './OnlineCourses';
import { QuotePrice, type Quote } from './Pricing';
import { bnDate } from './FreeComputerCourse';

export const COURSE_ROUTE = '#course/';

type CourseDetail = SaleCourse & { batchStart: string | null; outline: { day: number; titleBn: string; title: string }[] };

/** Public page of one course on sale: what it covers, the next batch and the price, with online admission. */
export function CourseDetailPage({ slug }: { slug: string }) {
  const [course, setCourse] = useState<CourseDetail | null>(null);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [onlinePayment, setOnlinePayment] = useState(false);
  const [error, setError] = useState('');
  const [buying, setBuying] = useState(false);
  const [orderToken, setOrderToken] = useState<string | null>(null);
  const { offers } = useSiteData();
  // A campaign running for this course sells it for less: point buyers to it
  const offer = offers.find((o) => o.course.mode === 'paid' && o.course.slug === slug && o.course.canBuy);

  useEffect(() => {
    window.scrollTo(0, 0);
    fetch(`${apiBase}/api/courses/${encodeURIComponent(slug)}`, { signal: AbortSignal.timeout(15000) })
      .then(async (r) => {
        const data = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(data.error || 'কোর্সটি লোড করা যায়নি। আবার চেষ্টা করুন।');
        setCourse(data.course);
        setQuote(data.quote);
        setOnlinePayment(Boolean(data.onlinePayment));
        document.title = `${data.course.titleBn} | Sombhabona iHub`;
      })
      .catch((e) => setError(networkErrorMessage(e)));
  }, [slug]);

  const canPay = quote && (quote.final === 0 || onlinePayment);
  // Days still named only "Day 1", "দিন ১"… say nothing yet: show the outline once real titles are set
  const generic = (t: string) => /^\s*(day|দিন)\s*[0-9০-৯]+\s*$/i.test(t);
  const outline = course?.outline.some((d) => !generic(d.titleBn) || !generic(d.title)) ? course.outline : [];

  return (
    <div className="font-bangla min-h-screen bg-cream text-ink">
      <header className="border-b border-ink/10 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-4 sm:px-6">
          <a href="/courses" className="flex items-center gap-2 font-semibold text-ink/70 hover:text-shonar">
            <ArrowLeft className="h-5 w-5" aria-hidden="true" /> সব কোর্স
          </a>
          <a href="/offers" className="brand-button-secondary px-4 py-2 text-sm">
            <Flame className="h-4 w-4" aria-hidden="true" /> চলমান অফার
          </a>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-12">
        {orderToken ? (
          <OrderResultView token={orderToken} onBack={() => setOrderToken(null)} />
        ) : error ? (
          <div className="mx-auto max-w-xl rounded-[2rem] bg-white p-8 text-center ring-1 ring-ink/10">
            <p role="alert" className="text-lg text-ink/80">{error}</p>
            <div className="mt-6 flex flex-wrap justify-center gap-3">
              <a href="/offers" className="brand-button-primary px-6">চলমান অফার দেখুন</a>
              <a href={`tel:${HELPLINE}`} className="brand-button-secondary px-6"><Phone className="h-4 w-4" aria-hidden="true" /> {HELPLINE}</a>
            </div>
          </div>
        ) : !course || !quote ? (
          <div className="flex justify-center py-24"><Loader2 className="h-10 w-10 animate-spin text-shonar" aria-label="লোড হচ্ছে" /></div>
        ) : (
          <div className="grid gap-8 lg:grid-cols-[1.4fr_1fr]">
            <div>
              <p className="pill bg-mint text-shonar"><BookOpen className="h-4 w-4" aria-hidden="true" /> অনলাইনে ভর্তি চলছে</p>
              <h1 className="mt-4 text-3xl font-bold leading-tight sm:text-4xl">{course.titleBn}</h1>
              <p className="mt-1 text-ink/60">{course.title}</p>
              {course.description && course.description.trim() !== course.titleBn.trim() && <p className="mt-5 whitespace-pre-line text-lg leading-8 text-ink/80">{course.description}</p>}

              <ul className="mt-6 grid gap-3 sm:grid-cols-2">
                {course.days ? <Fact icon={<Timer className="h-5 w-5" />}>{toBn(course.days)} দিনের কোর্স</Fact> : null}
                {course.batchStart && <Fact icon={<CalendarDays className="h-5 w-5" />}>ব্যাচ {course.batch} — শুরু {bnDate(course.batchStart)}</Fact>}
                <Fact icon={<BookOpen className="h-5 w-5" />}>স্লাইড, ভিডিও, ল্যাব ও কুইজ — লার্নিং পোর্টালে</Fact>
                <Fact icon={<Award className="h-5 w-5" />}>অনলাইনে যাচাইযোগ্য সার্টিফিকেট, কোর্স ফি-র মধ্যে</Fact>
              </ul>

              {outline.length > 0 && (
                <section className="mt-10" aria-labelledby="outline-title">
                  <h2 id="outline-title" className="text-2xl font-bold">কোর্সে যা শিখবেন</h2>
                  <ol className="mt-4 space-y-2">
                    {outline.map((d) => (
                      <li key={d.day} className="flex gap-4 rounded-2xl bg-white p-4 ring-1 ring-ink/10">
                        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-mint font-bold text-shonar">{toBn(d.day)}</span>
                        <div className="min-w-0">
                          <p className="font-semibold">{d.titleBn}</p>
                          {d.title && d.title !== d.titleBn && <p className="text-sm text-ink/60">{d.title}</p>}
                        </div>
                      </li>
                    ))}
                  </ol>
                </section>
              )}
            </div>

            <aside className="lg:sticky lg:top-6 lg:self-start">
              <div className="rounded-[2rem] bg-white p-6 shadow-[0_24px_60px_-40px_rgba(14,42,34,0.45)] ring-1 ring-ink/10">
                <p className="text-sm font-semibold text-ink/60">কোর্স ফি</p>
                <div className="mt-1"><QuotePrice quote={quote} /></div>

                {offer && offer.quote && offer.quote.final < quote.final && (
                  <a href={`/c/${encodeURIComponent(offer.slug)}`} className="mt-4 flex items-center gap-2 rounded-2xl bg-sunrise/25 p-3 text-sm font-semibold text-ink hover:bg-sunrise/40">
                    <Flame className="h-5 w-5 shrink-0 text-red-600" aria-hidden="true" />
                    <span>অফার চলছে — এখন মাত্র {offer.quote.final > 0 ? `৳${toBn(offer.quote.final.toLocaleString('en-US'))}` : 'ফ্রি'}। অফার পেজ দেখুন</span>
                  </a>
                )}

                {/* Online payment or "register only, pay at the centre" — chosen in the form */}
                <button type="button" className="brand-button-primary mt-5 w-full" onClick={() => setBuying(true)}>
                  {quote.final > 0 ? 'ভর্তি / রেজিস্ট্রেশন করুন' : 'ফ্রি ভর্তি'}
                </button>
                {quote.final > 0 && <p className="mt-2 text-center text-xs text-ink/55">{canPay ? 'অনলাইনে পেমেন্ট করুন অথবা শুধু রেজিস্ট্রেশন করে সেন্টারে পেমেন্ট দিন' : 'অনলাইন পেমেন্ট এখন বন্ধ — রেজিস্ট্রেশন করে সেন্টারে পেমেন্ট দিন'}</p>}
                <a href={`tel:${HELPLINE}`} className="brand-button-secondary mt-3 w-full"><Phone className="h-4 w-4" aria-hidden="true" /> প্রশ্ন থাকলে কল করুন: {HELPLINE}</a>

                <ul className="mt-5 space-y-2 border-t border-ink/10 pt-5 text-sm text-ink/70">
                  <li className="flex gap-2"><ShieldCheck className="h-4 w-4 shrink-0 text-shonar" aria-hidden="true" /> নিরাপদ পেমেন্ট — shurjoPay (বিকাশ, নগদ, রকেট, কার্ড)</li>
                  <li className="flex gap-2"><Check className="h-4 w-4 shrink-0 text-shonar" aria-hidden="true" /> কুপন কোড থাকলে ভর্তি ফর্মে দিন</li>
                  <li className="flex gap-2"><Check className="h-4 w-4 shrink-0 text-shonar" aria-hidden="true" /> ভর্তির পর মোবাইল নম্বর ও PIN দিয়ে লার্নিং পোর্টালে লগইন</li>
                </ul>
              </div>
            </aside>
          </div>
        )}
      </main>

      {buying && course && (
        <BuyDialog
          course={course}
          onlinePayment={onlinePayment}
          onClose={() => setBuying(false)}
          onDone={(token) => {
            setBuying(false);
            setOrderToken(token);
            window.scrollTo(0, 0);
          }}
        />
      )}
    </div>
  );
}

function Fact({ icon, children }: { icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <li className="flex items-center gap-3 rounded-2xl bg-white p-4 ring-1 ring-ink/10">
      <span className="text-shonar" aria-hidden="true">{icon}</span>
      <span className="text-ink/80">{children}</span>
    </li>
  );
}
