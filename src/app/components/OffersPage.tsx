import { useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, Award, CalendarDays, Check, Clock, ExternalLink, Flame, Loader2, LogIn, Megaphone, Phone, Share2, Timer } from 'lucide-react';
import { apiBase, hashParams, HELPLINE, networkErrorMessage, toBn } from '../lib/freeCourse';
import { BuyDialog, OrderResultView } from './OnlineCourses';
import { Countdown, QuotePrice, tk, type Quote } from './Pricing';
import { bnDate } from './FreeComputerCourse';

export const OFFERS_HASH = '#offers';

type Offer = {
  slug: string;
  title: string;
  badge: string;
  headline: string;
  subheadline: string;
  bannerUrl: string | null;
  endsAt: string | null;
  course: {
    mode: 'free' | 'paid';
    title: string;
    titleBn: string;
    days: number;
    batch: { code: string; startDate: string | null } | null;
    canBuy: boolean;
    onlinePayment: boolean;
    fees: { admission: number; certificate: number } | null;
  };
  quote: Quote | null;
};

const pageOf = (o: Offer) => (o.course.mode === 'free' ? '#free-computer' : `#c/${o.slug}`);
// Shared links use the clean address (/c/<name>); the site opens it as the same page
const fullUrl = (o: Offer) => `${window.location.origin}${o.course.mode === 'free' ? '/free-computer' : `/c/${o.slug}`}`;

/** Every running campaign on one page; paid courses can be bought right here. */
export function OffersPage() {
  const [offers, setOffers] = useState<Offer[] | null>(null);
  const [error, setError] = useState('');
  const [buying, setBuying] = useState<Offer | null>(null);
  const [orderToken, setOrderToken] = useState(() => hashParams(window.location.hash).get('order'));

  useEffect(() => {
    document.title = 'চলমান অফার | Sombhabona iHub';
    fetch(`${apiBase}/api/campaigns`, { signal: AbortSignal.timeout(15000) })
      .then(async (r) => {
        if (!r.ok) throw new Error('অফারগুলো লোড করা যায়নি। আবার চেষ্টা করুন।');
        setOffers(((await r.json()) as { offers: Offer[] }).offers);
      })
      .catch((e) => setError(networkErrorMessage(e)));
  }, []);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [orderToken]);

  // Follow the address bar (e.g. coming back to #offers while a result is showing)
  useEffect(() => {
    const onHash = () => setOrderToken(hashParams(window.location.hash).get('order'));
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  return (
    <div className="font-bangla min-h-screen bg-cream text-ink">
      <header className="border-b border-ink/10 bg-white">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-4 sm:px-6">
          <a href="#home" className="flex items-center gap-2 font-semibold text-ink/70 hover:text-shonar">
            <ArrowLeft className="h-5 w-5" aria-hidden="true" /> সম্ভাবনা ইনোভেশন হাব
          </a>
          <span className="flex items-center gap-2">
            <a href={`tel:${HELPLINE}`} className="hidden items-center gap-2 text-sm font-semibold text-ink/70 hover:text-shonar sm:flex"><Phone className="h-4 w-4" aria-hidden="true" /> {toBn(HELPLINE)}</a>
            <a href="/learn/" className="brand-button-secondary px-4 py-2 text-sm"><LogIn className="h-4 w-4" aria-hidden="true" /> লার্নিং পোর্টাল</a>
          </span>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-8 sm:px-6 sm:py-12">
        {orderToken ? (
          <OrderResultView token={orderToken} onBack={() => { window.history.replaceState(null, '', OFFERS_HASH); setOrderToken(null); }} />
        ) : (
          <>
            <div className="max-w-3xl">
              <p className="pill bg-red-50 text-red-700"><Flame className="h-4 w-4" aria-hidden="true" /> সীমিত সময়ের অফার</p>
              <h1 className="mt-4 text-3xl font-bold leading-tight sm:text-4xl">চলমান অফার ও কোর্স</h1>
              <p className="mt-3 text-lg text-ink/70">এখন যেসব কোর্সে বিশেষ অফারে ভর্তি চলছে। এখান থেকেই সরাসরি অনলাইনে পেমেন্ট করে ভর্তি হতে পারবেন — কুপন কোড থাকলে পেমেন্টের আগে লিখুন।</p>
            </div>

            {error && <p role="alert" className="mt-6 rounded-2xl bg-red-50 p-4 text-red-800">{error}</p>}
            {!offers && !error && <div className="flex justify-center py-20"><Loader2 className="h-10 w-10 animate-spin text-shonar" aria-label="লোড হচ্ছে" /></div>}
            {offers && !offers.length && (
              <div className="mt-10 rounded-[2rem] bg-white p-10 text-center ring-1 ring-ink/10">
                <Megaphone className="mx-auto h-10 w-10 text-ink/30" aria-hidden="true" />
                <p className="mt-3 text-lg text-ink/70">এই মুহূর্তে কোনো অফার চলছে না।</p>
                <a href="#enroll" className="brand-button-primary mt-5">সব কোর্স দেখুন</a>
              </div>
            )}
            {offers && offers.length > 0 && (
              <div className="mt-10 grid gap-6 md:grid-cols-2 xl:grid-cols-3">
                {offers.map((o) => <OfferCard key={o.slug} offer={o} onBuy={() => setBuying(o)} />)}
              </div>
            )}
            {offers && offers.length > 0 && (
              <p className="mt-10 text-center text-ink/70">অফারের বাইরের কোর্সগুলোও দেখুন — <a href="#enroll" className="font-semibold text-shonar underline">সব কোর্স</a></p>
            )}
          </>
        )}
      </main>

      <footer className="bg-ink py-5 text-center text-sm text-white/85">আয়োজনে: সম্ভাবনা ইনোভেশন হাব · যোগাযোগ {toBn(HELPLINE)}</footer>

      {buying && buying.quote && (
        <BuyDialog
          course={{ slug: buying.slug, title: buying.course.title, titleBn: buying.course.titleBn, description: '', price: buying.quote.final, batch: buying.course.batch?.code ?? '', days: buying.course.days }}
          campaign={{ slug: buying.slug, quote: buying.quote }}
          onlinePayment={buying.course.onlinePayment}
          onClose={() => setBuying(null)}
          onDone={(token) => {
            setBuying(null);
            window.history.replaceState(null, '', `${OFFERS_HASH}?order=${token}`);
            setOrderToken(token);
          }}
        />
      )}
    </div>
  );
}

function OfferCard({ offer: o, onBuy }: { offer: Offer; onBuy: () => void }) {
  const free = o.course.mode === 'free';
  const [shared, setShared] = useState(false);
  // Phones: the share sheet (WhatsApp, Messenger…); computers: copy the link
  const share = async () => {
    const url = fullUrl(o);
    const touch = window.matchMedia?.('(pointer: coarse)').matches;
    if (touch && navigator.share) {
      try {
        await navigator.share({ title: o.headline, text: o.subheadline || o.course.titleBn, url });
        return;
      } catch (e) {
        if (e instanceof DOMException && e.name === 'AbortError') return; // closed the share sheet
      }
    }
    try {
      await navigator.clipboard.writeText(url);
    } catch {
      window.prompt('অফারের লিংক কপি করুন:', url); // clipboard blocked: show it to copy by hand
      return;
    }
    setShared(true);
    window.setTimeout(() => setShared(false), 2500);
  };
  // Paid offers can always be joined: online payment, or register and pay at the centre
  const paidOk = !free && o.course.canBuy && o.quote;
  return (
    <article className="flex flex-col overflow-hidden rounded-[2rem] bg-white shadow-[0_24px_60px_-40px_rgba(14,42,34,0.45)] ring-1 ring-ink/10">
      <a href={pageOf(o)} className="relative block">
        {o.bannerUrl ? (
          <img src={`${apiBase}${o.bannerUrl}`} alt="" className="aspect-[16/9] w-full object-cover" loading="lazy" />
        ) : (
          <div className="flex aspect-[16/9] w-full items-center justify-center bg-shonar px-6 text-center">
            <span className="text-2xl font-bold leading-snug text-sunrise">{o.course.titleBn}</span>
          </div>
        )}
        {o.badge && <span className="absolute left-4 top-4 rounded-full bg-sunrise px-3 py-1 text-sm font-bold text-ink shadow">{o.badge}</span>}
      </a>
      <div className="flex flex-1 flex-col p-6">
        <h2 className="text-xl font-bold leading-snug">
          <a href={pageOf(o)} className="hover:text-shonar">{o.headline}</a>
        </h2>
        {o.subheadline && <p className="mt-1 text-ink/70">{o.subheadline}</p>}
        <ul className="mt-4 space-y-1.5 text-sm text-ink/75">
          {o.course.days > 0 && <li className="flex items-center gap-2"><Timer className="h-4 w-4 text-shonar" aria-hidden="true" /> {toBn(o.course.days)} দিনের কোর্স</li>}
          {o.course.batch?.startDate && <li className="flex items-center gap-2"><CalendarDays className="h-4 w-4 text-shonar" aria-hidden="true" /> শুরু {bnDate(o.course.batch.startDate)}</li>}
          <li className="flex items-center gap-2"><Award className="h-4 w-4 text-shonar" aria-hidden="true" /> {free ? 'অনলাইনে যাচাইযোগ্য সার্টিফিকেট (ঐচ্ছিক)' : 'সার্টিফিকেট ফি-র মধ্যে অন্তর্ভুক্ত'}</li>
          {o.endsAt && <li className="flex items-center gap-2"><Clock className="h-4 w-4 text-shonar" aria-hidden="true" /> অফার চলবে {new Date(o.endsAt).toLocaleDateString('bn-BD', { day: 'numeric', month: 'long', timeZone: 'Asia/Dhaka' })} পর্যন্ত</li>}
        </ul>

        <div className="mt-auto pt-5">
          {free ? (
            <p className="text-3xl font-bold text-shonar">ভর্তি ফি {tk(o.course.fees?.admission ?? 200)}</p>
          ) : o.quote ? (
            <>
              <QuotePrice quote={o.quote} />
              {o.quote.offerEndsAt && <div className="mt-3"><Countdown until={o.quote.offerEndsAt} /></div>}
            </>
          ) : null}
          <div className="mt-4 flex items-center justify-between gap-2 rounded-2xl bg-cream px-4 py-2.5 text-sm">
            <a href={pageOf(o)} className="flex min-w-0 items-center gap-1.5 font-semibold text-shonar hover:underline">
              <ExternalLink className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="truncate">অফারের পূর্ণ পেজ দেখুন</span>
            </a>
            <button type="button" onClick={share} className="flex shrink-0 items-center gap-1 rounded-full px-2 py-1 text-ink/60 hover:bg-white hover:text-shonar" aria-label="অফারের লিংক শেয়ার করুন">
              {shared ? <Check className="h-4 w-4 text-shonar" aria-hidden="true" /> : <Share2 className="h-4 w-4" aria-hidden="true" />}
              {shared ? 'লিংক কপি হয়েছে' : 'শেয়ার'}
            </button>
          </div>
          <div className="mt-3 flex gap-2">
            {free ? (
              <a href="#free-computer" className="brand-button-primary flex-1 px-4">রেজিস্ট্রেশন করুন <ArrowRight className="h-4 w-4" aria-hidden="true" /></a>
            ) : paidOk ? (
              <button type="button" className="brand-button-primary flex-1 px-4" onClick={onBuy}>{o.quote!.final > 0 ? 'ভর্তি হন' : 'ফ্রি ভর্তি'}</button>
            ) : (
              <span className="flex-1 rounded-full bg-cream px-4 py-3 text-center text-sm text-ink/60">এই মুহূর্তে ভর্তি বন্ধ — কল করুন</span>
            )}
            <a href={pageOf(o)} className="brand-button-secondary px-4">বিস্তারিত</a>
          </div>
        </div>
      </div>
    </article>
  );
}
