import { useEffect, useState } from 'react';
import { ArrowRight, CalendarDays, Flame, Gift } from 'lucide-react';
import { apiBase, toBn } from '../lib/freeCourse';
import { offerHref, useSiteData, type Offer } from '../lib/siteData';
import { tk } from './Pricing';
import { bnDate } from './FreeComputerCourse';

type FreeStats = { admissionOpen: boolean; startDate: string | null; seatsLeft: number; admissionFee: number };

/** Home page: the campaigns running now, plus the free course while its admission is open. */
export function OffersStrip() {
  const { loaded, offers } = useSiteData();
  const freeLive = offers.some((o) => o.course.mode === 'free');
  const [free, setFree] = useState<FreeStats | null>(null);

  // The free course page (original version) is shown here only when no campaign covers it
  useEffect(() => {
    if (!loaded || freeLive) return;
    fetch(`${apiBase}/api/free-course/stats`, { signal: AbortSignal.timeout(10000) })
      .then((r) => (r.ok ? r.json() : null))
      .then((s: FreeStats | null) => setFree(s?.admissionOpen ? s : null))
      .catch(() => setFree(null));
  }, [loaded, freeLive]);

  if (!loaded || (offers.length === 0 && !free)) return null;
  const shown = offers.slice(0, 3);

  return (
    <section id="offers-now" aria-labelledby="offers-now-title" className="relative pb-16 md:pb-20">
      <div className="section-shell">
        <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
          <div>
            <span className="pill mb-3 bg-sunrise text-ink"><Flame size={14} /> Running now</span>
            <h2 id="offers-now-title" className="text-2xl font-semibold text-ink md:text-3xl">Current offers & free admission</h2>
          </div>
          {offers.length > 0 && (
            <a href="/offers" className="inline-flex items-center gap-1.5 text-sm font-bold text-shonar hover:gap-2.5">
              See all offers{offers.length > shown.length ? ` (${offers.length})` : ''} <ArrowRight size={16} />
            </a>
          )}
        </div>

        <div className="font-bangla grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {shown.map((o) => <OfferTile key={o.slug} offer={o} />)}
          {free && !freeLive && (
            <a href="/free-computer" className="group flex flex-col rounded-[1.75rem] bg-shonar p-6 text-white shadow-[0_24px_60px_-40px_rgba(11,110,79,0.9)] transition-transform hover:-translate-y-1">
              <span className="flex w-fit items-center gap-1.5 rounded-full bg-sunrise px-3 py-1 text-sm font-bold text-ink"><Gift size={14} /> ফ্রি কোর্স</span>
              <h3 className="mt-4 text-xl font-bold leading-snug">৭ দিনের ফ্রি কম্পিউটার কোর্স</h3>
              <p className="mt-1 text-white/80">ভর্তি ফি মাত্র {tk(free.admissionFee)} — সীমিত আসন</p>
              <ul className="mt-4 space-y-1.5 text-sm text-white/85">
                {free.startDate && <li className="flex items-center gap-2"><CalendarDays size={16} aria-hidden="true" /> শুরু {bnDate(free.startDate)}</li>}
                {free.seatsLeft > 0 && <li>আসন বাকি {toBn(free.seatsLeft)}টি</li>}
              </ul>
              <span className="mt-auto inline-flex items-center gap-1.5 pt-5 font-bold text-sunrise group-hover:gap-2.5">রেজিস্ট্রেশন করুন <ArrowRight size={16} /></span>
            </a>
          )}
        </div>
      </div>
    </section>
  );
}

function OfferTile({ offer: o }: { offer: Offer }) {
  const free = o.course.mode === 'free';
  const q = o.quote;
  const pct = q && q.discount > 0 && q.listPrice > 0 ? Math.round((q.discount / q.listPrice) * 100) : 0;
  return (
    <a href={offerHref(o)} className="group flex overflow-hidden rounded-[1.75rem] bg-white ring-1 ring-ink/10 transition-all hover:-translate-y-1 hover:ring-shonar/40">
      {o.bannerUrl && <img src={`${apiBase}${o.bannerUrl}`} alt="" loading="lazy" className="hidden w-32 shrink-0 object-cover sm:block" />}
      <div className="flex min-w-0 flex-1 flex-col p-5">
        {o.badge && <span className="mb-2 w-fit rounded-full bg-sunrise px-2.5 py-0.5 text-xs font-bold text-ink">{o.badge}</span>}
        <h3 className="text-lg font-bold leading-snug text-ink group-hover:text-shonar">{o.headline}</h3>
        {o.course.batch?.startDate && <p className="mt-1 text-sm text-ink/65">শুরু {bnDate(o.course.batch.startDate)}</p>}
        <div className="mt-auto flex flex-wrap items-end justify-between gap-2 pt-4">
          <p className="flex flex-wrap items-baseline gap-x-2">
            {free ? (
              <span className="text-xl font-bold text-shonar">ভর্তি ফি {tk(o.course.fees?.admission ?? 0)}</span>
            ) : q ? (
              <>
                <span className="text-2xl font-bold text-shonar">{tk(q.final)}</span>
                {q.discount > 0 && <span className="text-sm text-ink/45 line-through">{tk(q.listPrice)}</span>}
                {pct > 0 && <span className="rounded-full bg-red-600 px-2 py-0.5 text-xs font-bold text-white">{toBn(pct)}% ছাড়</span>}
              </>
            ) : null}
          </p>
          <span className="inline-flex items-center gap-1 text-sm font-bold text-shonar group-hover:gap-2">বিস্তারিত <ArrowRight size={15} /></span>
        </div>
      </div>
    </a>
  );
}
