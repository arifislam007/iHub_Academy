import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  ArrowRight, Award, BadgeCheck, CalendarDays, CheckCircle2, ChevronDown, CircleAlert, Clock, GraduationCap, Loader2, MapPin, Phone, ShieldCheck, Sparkles, Timer, Users, Wallet,
} from 'lucide-react';
import { apiBase, hashParams, HELPLINE, networkErrorMessage, toBn, VERIFY_HASH } from '../lib/freeCourse';
import { OrderResultView, PayChoice } from './OnlineCourses';
import { Countdown, CouponInput, QuotePrice, tk, type Quote } from './Pricing';
import { bnDate, FeeCard, FreeCourseRegistration, SeatCard, scrollToForm, type Stats } from './FreeComputerCourse';

export type SectionId = 'hero' | 'facts' | 'curriculum' | 'highlights' | 'info' | 'audience' | 'pricing' | 'faq' | 'contact';

export type CampaignContent = {
  badge: string;
  headline: string;
  subheadline: string;
  intro: string;
  ctaText: string;
  phone: string;
  address: string;
  curriculumTitle: string;
  curriculumMode: 'course' | 'custom';
  curriculum: string[];
  highlightsTitle: string;
  highlights: { title: string; text: string }[];
  info: { eyebrow: string; title: string; text: string; bullets: string[]; cards: string[] };
  audienceTitle: string;
  audience: string[];
  pricingTitle: string;
  pricingNote: string;
  faq: { q: string; a: string }[];
  footerText: string;
  sections: { id: SectionId; on: boolean }[];
};

export type CampaignPayload = {
  campaign: {
    id: number;
    slug: string;
    title: string;
    status: 'draft' | 'live' | 'ended';
    closed: boolean;
    content: CampaignContent;
    offerPrice: number | null;
    offerEndsAt: string | null;
    endsAt: string | null;
    bannerUrl: string | null;
  };
  course: {
    mode: 'free' | 'paid';
    slug: string;
    title: string;
    titleBn: string;
    description: string;
    days: { day: number; titleBn: string; titleEn: string }[];
    batch: { code: string; batchNo: string; startDate: string | null; endDate: string | null; classTime: string; orientationTime: string; seats: number; admissionOpen: boolean } | null;
    onlinePayment: boolean;
    canBuy?: boolean;
    fees?: { admission: number; certificate: number };
  };
  quote?: Quote;
};

/** Loads a live campaign by its link name and shows it. `fallback` is shown when it does not exist / is not live. */
export function CampaignRoute({ slug, fallback }: { slug: string; fallback?: ReactNode }) {
  const [data, setData] = useState<CampaignPayload | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'missing'>('loading');

  useEffect(() => {
    setState('loading');
    fetch(`${apiBase}/api/campaigns/${encodeURIComponent(slug)}`, { signal: AbortSignal.timeout(15000) })
      .then(async (r) => {
        if (!r.ok) throw new Error('missing');
        const d = (await r.json()) as CampaignPayload;
        // The free course falls back to its original page unless the campaign is live
        if (fallback && d.campaign.closed) throw new Error('closed');
        setData(d);
        setState('ready');
      })
      .catch(() => setState('missing'));
  }, [slug]); // eslint-disable-line react-hooks/exhaustive-deps

  if (state === 'loading') {
    return <div className="flex min-h-screen items-center justify-center bg-cream"><Loader2 className="h-10 w-10 animate-spin text-shonar" aria-label="লোড হচ্ছে" /></div>;
  }
  if (state === 'missing' || !data) {
    return fallback ? <>{fallback}</> : (
      <div className="font-bangla flex min-h-screen flex-col items-center justify-center gap-4 bg-cream p-6 text-center">
        <p className="text-xl font-semibold">এই অফারটি পাওয়া যায়নি বা শেষ হয়ে গেছে।</p>
        <a href="#enroll" className="brand-button-primary">সব কোর্স দেখুন</a>
      </div>
    );
  }
  return <CampaignPage data={data} />;
}

/** The landing page template. `preview` = shown to staff from the admin (buying disabled). */
export function CampaignPage({ data, preview = false }: { data: CampaignPayload; preview?: boolean }) {
  const { campaign, course } = data;
  const c = campaign.content;
  const free = course.mode === 'free';
  const phone = c.phone || HELPLINE;
  const [stats, setStats] = useState<Stats | null>(null);
  const [orderToken, setOrderToken] = useState(() => (preview ? null : hashParams(window.location.hash).get('order')));

  useEffect(() => {
    if (preview) return;
    document.title = `${campaign.title} | Sombhabona iHub`;
    window.scrollTo(0, 0);
  }, [campaign.title, preview]);

  // Free course: live seats and fees come from the free-course stats
  useEffect(() => {
    if (!free) return;
    fetch(`${apiBase}/api/free-course/stats`, { signal: AbortSignal.timeout(10000) })
      .then((r) => (r.ok ? r.json() : null))
      .then((d: Stats | null) => d && setStats(d))
      .catch(() => {});
  }, [free]);

  const goBuy = () => (free ? scrollToForm() : document.getElementById('buy')?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  const days = free ? 7 : course.days.length;
  const startDate = free ? stats?.startDate ?? course.batch?.startDate : course.batch?.startDate;
  const cta = c.ctaText || 'এখনই ভর্তি হন';
  const closed = campaign.closed && !preview;

  if (orderToken) {
    return (
      <Shell c={c} phone={phone} cta={cta} onCta={goBuy}>
        <div className="section-shell py-10">
          <OrderResultView
            token={orderToken}
            onBack={() => {
              window.history.replaceState(null, '', `#c/${campaign.slug}`);
              setOrderToken(null);
            }}
          />
        </div>
      </Shell>
    );
  }

  const sections: Record<SectionId, () => ReactNode> = {
    hero: () => (
      <section key="hero" className="bg-shonar text-white">
        <div className="section-shell grid gap-10 py-12 md:py-16 lg:grid-cols-[1.25fr_0.75fr] lg:items-center">
          <div>
            {(c.badge || closed) && (
              <span className={`inline-flex rounded-full px-4 py-1.5 text-sm font-bold ${closed ? 'bg-white/90 text-red-700' : 'bg-sunrise text-ink'}`}>
                {closed ? 'এই অফার শেষ হয়েছে' : c.badge}
              </span>
            )}
            <h1 className="mt-5 text-4xl font-bold leading-tight text-sunrise md:text-6xl">{c.headline || course.titleBn}</h1>
            {c.subheadline && <p className="mt-4 text-2xl font-semibold md:text-3xl">{c.subheadline}</p>}
            {c.intro && <p className="mt-4 max-w-2xl whitespace-pre-line text-lg leading-8 text-white/85">{c.intro}</p>}
            <div className="mt-8 flex flex-wrap gap-3">
              <button type="button" onClick={goBuy} className="brand-button-primary px-7 py-3.5 text-lg" disabled={closed}>
                {cta} <ArrowRight size={20} aria-hidden />
              </button>
              <a href={`tel:${phone}`} className="inline-flex items-center gap-2 rounded-full border-2 border-white/40 px-6 py-3 font-semibold transition hover:bg-white/10">
                <Phone size={18} aria-hidden /> কল করুন
              </a>
            </div>
          </div>
          <div className="space-y-4">
            {campaign.bannerUrl && (
              <img src={`${apiBase}${campaign.bannerUrl}`} alt="" className="w-full rounded-3xl object-cover shadow-2xl ring-4 ring-white/20" />
            )}
            {free ? (
              <SeatCard seatsTotal={stats?.seatsTotal ?? course.batch?.seats ?? 24} seatsLeft={stats?.seatsLeft} />
            ) : data.quote && (
              <div className="rounded-3xl bg-white p-6 text-ink shadow-2xl">
                <p className="text-sm font-semibold text-ink/60">কোর্স ফি</p>
                <div className="mt-1"><QuotePrice quote={data.quote} /></div>
                <div className="mt-4"><Countdown until={data.quote.offerEndsAt} /></div>
                <button type="button" onClick={goBuy} className="brand-button-green mt-5 w-full" disabled={closed}>{cta}</button>
              </div>
            )}
          </div>
        </div>
      </section>
    ),

    facts: () => (
      <section key="facts" className="border-b border-ink/10 bg-white py-8">
        <dl className="section-shell grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {[
            { icon: CalendarDays, label: free ? 'ওরিয়েন্টেশন ক্লাস' : 'ক্লাস শুরু', value: startDate ? bnDate(startDate) : 'শীঘ্রই জানানো হবে' },
            { icon: Clock, label: 'সময়', value: stats?.classTime || course.batch?.classTime || '—' },
            { icon: Timer, label: 'মেয়াদ', value: days ? `${toBn(days)} দিন` : '—' },
            { icon: Award, label: 'সার্টিফিকেট', value: free ? 'অনলাইনে যাচাইযোগ্য' : 'ফি-র মধ্যে অন্তর্ভুক্ত' },
          ].map((f) => (
            <div key={f.label} className="rounded-2xl bg-cream p-4">
              <dt className="flex items-center gap-2 text-sm text-ink/60"><f.icon size={16} aria-hidden /> {f.label}</dt>
              <dd className="mt-1 text-lg font-bold">{f.value}</dd>
            </div>
          ))}
        </dl>
      </section>
    ),

    curriculum: () => {
      const items = c.curriculumMode === 'custom' && c.curriculum.length ? c.curriculum : course.days.map((d) => d.titleBn || d.titleEn);
      if (!items.length) return null;
      return (
        <section key="curriculum" className="py-14 md:py-20">
          <div className="section-shell">
            <h2 className="text-3xl font-bold text-shonar md:text-4xl">{c.curriculumTitle || 'কোর্সে যা যা শেখানো হবে'}</h2>
            <ul className="mt-8 grid gap-3 md:grid-cols-2">
              {items.map((t, i) => (
                <li key={`${i}-${t}`} className={`flex items-center gap-4 rounded-2xl border border-shonar/30 bg-white p-4 ${items.length % 2 === 1 && i === items.length - 1 ? 'md:col-span-2' : ''}`}>
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-shonar font-bold text-white">{toBn(i + 1)}</span>
                  <span className="text-lg font-semibold">{t}</span>
                </li>
              ))}
            </ul>
          </div>
        </section>
      );
    },

    highlights: () =>
      c.highlights.length ? (
        <section key="highlights" className="bg-mint/60 py-14 md:py-20">
          <div className="section-shell">
            <h2 className="text-3xl font-bold text-shonar md:text-4xl">{c.highlightsTitle || 'কেন এই কোর্স'}</h2>
            <div className="mt-8 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
              {c.highlights.map((h) => (
                <div key={h.title} className="rounded-3xl bg-white p-6 shadow-sm">
                  <Sparkles className="text-sunrise-deep" aria-hidden />
                  <h3 className="mt-3 text-xl font-bold">{h.title}</h3>
                  {h.text && <p className="mt-2 whitespace-pre-line text-ink/75">{h.text}</p>}
                </div>
              ))}
            </div>
          </div>
        </section>
      ) : null,

    info: () =>
      c.info.title || c.info.text ? (
        <section key="info" className="bg-ink py-14 text-white md:py-20">
          <div className="section-shell grid gap-10 lg:grid-cols-2 lg:items-center">
            <div>
              {c.info.eyebrow && <span className="section-eyebrow-dark">{c.info.eyebrow}</span>}
              {c.info.title && <h2 className="mt-4 text-3xl font-bold leading-snug md:text-4xl">{c.info.title}</h2>}
              {c.info.text && <p className="mt-4 whitespace-pre-line text-lg leading-8 text-white/80">{c.info.text}</p>}
              {c.info.bullets.length > 0 && (
                <ul className="mt-6 space-y-2 text-white/85">
                  {c.info.bullets.map((t) => <li key={t} className="flex items-start gap-2"><CheckCircle2 size={20} className="mt-0.5 shrink-0 text-sprout" aria-hidden /> {t}</li>)}
                </ul>
              )}
            </div>
            {c.info.cards.length > 0 && (
              <ul className="grid gap-3 sm:grid-cols-2">
                {c.info.cards.map((t) => (
                  <li key={t} className="rounded-2xl bg-white/5 p-5 ring-1 ring-white/15">
                    <BadgeCheck size={24} className="text-sunrise" aria-hidden />
                    <p className="mt-3 text-lg font-semibold">{t}</p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      ) : null,

    audience: () =>
      c.audience.length ? (
        <section key="audience" className="py-14 md:py-16">
          <div className="section-shell">
            <h2 className="text-3xl font-bold text-shonar md:text-4xl">{c.audienceTitle || 'কোর্সটি কাদের জন্য'}</h2>
            <ul className="mt-6 grid gap-3 md:grid-cols-2">
              {c.audience.map((t) => (
                <li key={t} className="flex items-start gap-3 rounded-2xl bg-white p-4 ring-1 ring-ink/10"><Users className="mt-0.5 shrink-0 text-shonar" aria-hidden /> {t}</li>
              ))}
            </ul>
          </div>
        </section>
      ) : null,

    pricing: () =>
      free ? (
        <div key="pricing">
          <section className="bg-sunrise/90 py-14 md:py-16">
            <div className="section-shell">
              <div className="grid gap-4 md:grid-cols-3">
                <FeeCard icon={Users} label="প্রতি ব্যাচে মাত্র" value={`${toBn(stats?.seatsTotal ?? course.batch?.seats ?? 24)}টি আসন`} />
                <FeeCard icon={Wallet} label="ভর্তি ফি" value={`${toBn(course.fees?.admission ?? 200)} টাকা`} note="প্রশিক্ষণ সম্পূর্ণ ফ্রি" />
                <FeeCard icon={Award} label="অফিসিয়াল ডিজিটাল সার্টিফিকেট (ঐচ্ছিক)" value={`${toBn(course.fees?.certificate ?? 100)} টাকা`} note="সার্টিফিকেট নম্বর দিয়ে যেকোনো সময় অনলাইনে যাচাই করা যাবে" />
              </div>
              {c.pricingNote && <p className="mx-auto mt-8 max-w-3xl whitespace-pre-line text-center text-lg font-semibold leading-8">{c.pricingNote}</p>}
            </div>
          </section>
          <section id="fc-register" className="scroll-mt-20 bg-mint py-14 md:py-20">
            <div className="section-shell grid gap-10 lg:grid-cols-[0.8fr_1.2fr]">
              <div>
                <h2 className="text-3xl font-bold text-shonar md:text-4xl">{c.pricingTitle || 'রেজিস্ট্রেশন করুন'}</h2>
                <p className="mt-4 text-lg leading-8 text-ink/75">নাম, মোবাইল নম্বর ও এলাকা দিন। চাইলে এখনই অনলাইনে ভর্তি ফি দিন (বিকাশ, নগদ, রকেট, কার্ড), অথবা শুধু রেজিস্ট্রেশন করে ওরিয়েন্টেশনের দিন সেন্টারে ফি দিন।</p>
                <ul className="mt-6 space-y-3 text-ink/80">
                  <li className="flex gap-3"><ShieldCheck className="shrink-0 text-shonar" aria-hidden /> নিরাপদ পেমেন্ট — shurjoPay</li>
                  <li className="flex gap-3"><Users className="shrink-0 text-shonar" aria-hidden /> ভর্তি ফি পরিশোধ করলেই আসন নিশ্চিত হবে</li>
                </ul>
              </div>
              {preview ? <p className="surface-card p-8 text-center text-ink/60">প্রিভিউ — রেজিস্ট্রেশন ফর্মটি এখানে দেখাবে।</p> : <FreeCourseRegistration stats={stats} />}
            </div>
          </section>
        </div>
      ) : (
        <BuySection key="pricing" data={data} preview={preview} onOrder={setOrderToken} />
      ),

    faq: () =>
      c.faq.length ? (
        <section key="faq" className="py-14 md:py-16">
          <div className="section-shell max-w-3xl">
            <h2 className="text-3xl font-bold text-shonar md:text-4xl">সাধারণ জিজ্ঞাসা</h2>
            <div className="mt-6 space-y-3">
              {c.faq.map((f) => (
                <details key={f.q} className="group rounded-2xl bg-white p-5 ring-1 ring-ink/10">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-3 text-lg font-semibold">
                    {f.q} <ChevronDown className="shrink-0 transition group-open:rotate-180" aria-hidden />
                  </summary>
                  <p className="mt-3 whitespace-pre-line leading-7 text-ink/75">{f.a}</p>
                </details>
              ))}
            </div>
          </div>
        </section>
      ) : null,

    contact: () => (
      <section key="contact" className="py-14 md:py-16">
        <div className="section-shell grid gap-4 md:grid-cols-3">
          <a href={VERIFY_HASH} className="surface-card flex items-start gap-4 p-6 transition hover:-translate-y-0.5">
            <BadgeCheck size={28} className="shrink-0 text-shonar" aria-hidden />
            <span>
              <span className="block text-lg font-bold">সার্টিফিকেট যাচাই করুন</span>
              <span className="mt-1 block text-ink/70">সার্টিফিকেট নম্বর দিয়ে যেকোনো সময় যাচাই করুন →</span>
            </span>
          </a>
          <a href={`tel:${phone}`} className="flex items-start gap-4 rounded-3xl bg-shonar p-6 text-white transition hover:-translate-y-0.5">
            <Phone size={28} className="shrink-0 text-sunrise" aria-hidden />
            <span>
              <span className="block text-sm text-white/80">যোগাযোগ ও ভর্তি</span>
              <span className="mt-1 block text-2xl font-bold text-sunrise">{toBn(phone)}</span>
            </span>
          </a>
          {c.address && (
            <div className="surface-card flex items-start gap-4 p-6">
              <MapPin size={28} className="shrink-0 text-shonar" aria-hidden />
              <span>
                <span className="block text-lg font-bold">প্রশিক্ষণ কেন্দ্রের ঠিকানা</span>
                <span className="mt-1 block text-ink/75">{c.address}</span>
              </span>
            </div>
          )}
        </div>
      </section>
    ),
  };

  return (
    <Shell c={c} phone={phone} cta={cta} onCta={goBuy} sticky={!free && !closed && data.quote ? data.quote : null}>
      {c.sections.filter((s) => s.on).map((s) => sections[s.id]?.())}
    </Shell>
  );
}

/** Header, footer and (paid courses, phones) a sticky price bar. */
function Shell({ c, phone, cta, onCta, children, sticky = null }: { c: CampaignContent; phone: string; cta: string; onCta: () => void; children: ReactNode; sticky?: Quote | null }) {
  return (
    <div className="font-bangla min-h-screen bg-cream text-ink">
      <header className="sticky top-0 z-40 border-b border-ink/10 bg-cream/90 backdrop-blur-xl">
        <div className="section-shell flex h-16 items-center justify-between gap-3">
          <a href="#home" className="flex items-center gap-2 font-bold text-shonar">
            <GraduationCap size={26} aria-hidden />
            <span className="leading-tight">Sombhabona<span className="block text-xs font-semibold text-ink/70">Innovation Hub</span></span>
          </a>
          <div className="flex items-center gap-2">
            <a href="#offers" className="hidden text-sm font-semibold text-ink/75 hover:text-shonar sm:inline">সব অফার</a>
            <a href={`tel:${phone}`} className="hidden items-center gap-2 text-sm font-semibold text-ink/75 hover:text-shonar sm:flex"><Phone size={16} aria-hidden /> {toBn(phone)}</a>
            <button type="button" onClick={onCta} className="brand-button-primary px-4 py-2 text-sm">{cta}</button>
          </div>
        </div>
      </header>
      <main className={sticky ? 'pb-20 md:pb-0' : ''}>{children}</main>
      <footer className="bg-ink py-5 text-center text-sm text-white/85">
        {c.footerText || 'আয়োজনে: সম্ভাবনা ইনোভেশন হাব'}
        <a href="#offers" className="ml-2 font-semibold text-sunrise hover:underline">· সব চলমান অফার দেখুন</a>
      </footer>
      {sticky && (
        <div className="fixed inset-x-0 bottom-0 z-40 flex items-center justify-between gap-3 border-t border-ink/10 bg-white/95 px-4 py-3 backdrop-blur md:hidden">
          <span>
            <span className="block text-xl font-bold text-shonar">{tk(sticky.final)}</span>
            {sticky.discount > 0 && <span className="text-sm text-ink/50 line-through">{tk(sticky.listPrice)}</span>}
          </span>
          <button type="button" onClick={onCta} className="brand-button-primary px-6 py-2.5">{cta}</button>
        </div>
      )}
    </div>
  );
}

/** Paid course: price, countdown, coupon, name + mobile, pay with shurjoPay. */
function BuySection({ data, preview, onOrder }: { data: CampaignPayload; preview: boolean; onOrder: (token: string) => void }) {
  const { campaign, course } = data;
  const c = campaign.content;
  const [quote, setQuote] = useState<Quote | undefined>(data.quote);
  const [coupon, setCoupon] = useState('');
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [website, setWebsite] = useState('');
  const [busy, setBusy] = useState<'' | 'pay' | 'register'>('');
  const payCashRef = useRef(false);
  const [error, setError] = useState('');
  const closed = (campaign.closed || !course.canBuy) && !preview;
  const needsPayment = (quote?.final ?? 0) > 0;

  const post = async <T,>(path: string, body: unknown): Promise<T> => {
    const r = await fetch(`${apiBase}/api/campaigns/${encodeURIComponent(campaign.slug)}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(30000),
    });
    const d = await r.json().catch(() => ({}));
    if (!r.ok) throw new Error((d as { error?: string }).error || 'কিছু একটা সমস্যা হয়েছে। আবার চেষ্টা করুন।');
    return d as T;
  };

  const applyCoupon = async (code: string) => {
    if (preview) return 'প্রিভিউতে কুপন যাচাই হয় না।';
    try {
      const q = await post<Quote>('/quote', { coupon: code });
      if (q.couponError) return q.couponError;
      setQuote(q);
      setCoupon(code);
      return null;
    } catch (e) {
      return networkErrorMessage(e);
    }
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (preview) return;
    const payCash = payCashRef.current && needsPayment;
    setBusy(payCash ? 'register' : 'pay');
    setError('');
    try {
      const out = await post<{ token: string; checkoutUrl?: string }>('/buy', { name, phone, email, coupon, website, payCash });
      if (out.checkoutUrl) {
        window.location.assign(out.checkoutUrl);
        return;
      }
      window.history.replaceState(null, '', `#c/${campaign.slug}?order=${out.token}`);
      onOrder(out.token);
    } catch (err) {
      setError(networkErrorMessage(err));
      setBusy('');
    }
  };

  return (
    <section id="buy" className="scroll-mt-20 bg-mint py-14 md:py-20">
      <div className="section-shell grid gap-10 lg:grid-cols-[0.9fr_1.1fr]">
        <div>
          <h2 className="text-3xl font-bold text-shonar md:text-4xl">{c.pricingTitle || 'কোর্স ফি'}</h2>
          <p className="mt-2 text-lg font-semibold">{course.titleBn}</p>
          {quote && <div className="mt-5"><QuotePrice quote={quote} size="xl" /></div>}
          {quote?.offerEndsAt && <div className="mt-5"><Countdown until={quote.offerEndsAt} /></div>}
          {c.pricingNote && <p className="mt-5 whitespace-pre-line leading-7 text-ink/75">{c.pricingNote}</p>}
          <ul className="mt-6 space-y-3 text-ink/80">
            <li className="flex gap-3"><Award className="shrink-0 text-shonar" aria-hidden /> সার্টিফিকেট কোর্স ফি-র মধ্যে অন্তর্ভুক্ত</li>
            <li className="flex gap-3"><ShieldCheck className="shrink-0 text-shonar" aria-hidden /> নিরাপদ পেমেন্ট — shurjoPay (বিকাশ, নগদ, রকেট, কার্ড)</li>
            {course.batch && <li className="flex gap-3"><CalendarDays className="shrink-0 text-shonar" aria-hidden /> ব্যাচ {course.batch.code}{course.batch.startDate ? ` · শুরু ${bnDate(course.batch.startDate)}` : ''}</li>}
          </ul>
        </div>

        <div className="surface-card p-6 md:p-8">
          {closed ? (
            <div className="text-center">
              <CircleAlert className="mx-auto h-12 w-12 text-sunrise-deep" aria-hidden />
              <p className="mt-3 text-xl font-bold">এই মুহূর্তে এই অফারে ভর্তি চলছে না</p>
              <p className="mt-2 text-ink/70">পরের ব্যাচের তথ্যের জন্য {toBn(c.phone || HELPLINE)} নম্বরে কল করুন।</p>
              <a href="#offers" className="brand-button-secondary mt-5">অন্য অফার দেখুন</a>
            </div>
          ) : (
            <form onSubmit={submit} className="space-y-5">
              {preview && <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">প্রিভিউ — লাইভ না হওয়া পর্যন্ত কেনা যাবে না।</p>}
              <label className="block">
                <span className="mb-1.5 block font-semibold">পূর্ণ নাম *</span>
                <input className="form-field" value={name} onChange={(e) => setName(e.target.value)} maxLength={100} required autoComplete="name" />
              </label>
              <label className="block">
                <span className="mb-1.5 block font-semibold">মোবাইল নম্বর (এটাই আপনার লগইন) *</span>
                <input className="form-field" value={phone} onChange={(e) => setPhone(e.target.value)} type="tel" inputMode="tel" placeholder="01XXXXXXXXX" maxLength={16} required autoComplete="tel" />
              </label>
              <label className="block">
                <span className="mb-1.5 block font-semibold">ইমেইল <span className="font-normal text-ink/55">(ঐচ্ছিক)</span></span>
                <input className="form-field" value={email} onChange={(e) => setEmail(e.target.value)} type="email" inputMode="email" placeholder="you@example.com" maxLength={254} autoComplete="email" autoCapitalize="none" spellCheck={false} />
                <span className="mt-1 block text-sm text-ink/60">দিলে কনফার্মেশন ও লগইন তথ্য (PIN) ইমেইলে পাবেন</span>
              </label>
              <div className="hidden" aria-hidden><input tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} /></div>
              {needsPayment || quote?.coupon ? (
                <CouponInput
                  applied={quote?.coupon ?? null}
                  onApply={applyCoupon}
                  onRemove={() => { setCoupon(''); setQuote(data.quote); }}
                  disabled={busy !== ''}
                />
              ) : null}
              {quote && (
                <div className="space-y-1.5 rounded-2xl bg-cream p-4 text-sm">
                  <p className="flex justify-between"><span className="text-ink/70">কোর্স ফি</span><span>{tk(quote.listPrice)}</span></p>
                  {quote.offerPrice !== null && <p className="flex justify-between text-shonar"><span>অফার ছাড়</span><span>− {tk(quote.listPrice - quote.offerPrice)}</span></p>}
                  {quote.coupon && <p className="flex justify-between text-shonar"><span>কুপন {quote.coupon.code}</span><span>− {tk(quote.coupon.saved)}</span></p>}
                  <p className="flex justify-between border-t border-ink/10 pt-2 text-lg font-bold"><span>মোট</span><span className="text-shonar">{tk(quote.final)}</span></p>
                </div>
              )}
              {error && <p role="alert" className="flex gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-red-700"><CircleAlert size={20} className="mt-0.5 shrink-0" aria-hidden /> {error}</p>}
              <PayChoice
                total={quote?.final ?? 0}
                onlinePayment={course.onlinePayment}
                busy={busy}
                disabled={preview}
                phone={c.phone || HELPLINE}
                choose={(cash) => { payCashRef.current = cash; }}
              />
            </form>
          )}
        </div>
      </div>
    </section>
  );
}
