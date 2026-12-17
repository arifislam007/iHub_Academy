import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ArrowLeft, Award, BookOpen, CalendarDays, CheckCircle2, Clock, KeyRound, Loader2, LogIn, Mail, Phone, ShieldCheck, X, XCircle } from 'lucide-react';
import { apiBase, hashParams, HELPLINE, networkErrorMessage, toBn } from '../lib/freeCourse';
import { CouponInput, tk, type Quote } from './Pricing';

export const ENROLL_HASH = '#enroll';

export type SaleCourse = { slug: string; title: string; titleBn: string; description: string; price: number; batch: string; days: number | null; enrolled?: boolean; availability?: 'buy' | 'free-course' | 'closed'; cashDue?: { amount: number; orderId: string } | null };

export type OrderResult = {
  status: 'paid' | 'initiated' | 'cash_due' | 'cancelled' | 'failed';
  orderId?: string;
  course: { title: string; titleBn: string };
  amount: number;
  batch: string;
  phone: string;
  login?: { phone: string; pin: string | null; existing: boolean; shownBefore: boolean; emailedTo?: string | null };
};

export const taka = (n: number) => (n > 0 ? `৳${toBn(n.toLocaleString('en-US'))}` : 'ফ্রি');

async function getJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${apiBase}${path}`, { ...init, headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) }, signal: AbortSignal.timeout(30000) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: string }).error || 'কিছু একটা সমস্যা হয়েছে। আবার চেষ্টা করুন।');
  return data as T;
}

/** Public course list: buy with name + mobile, pay with shurjoPay, get enrolled. */
export function OnlineCourses() {
  const [courses, setCourses] = useState<SaleCourse[] | null>(null);
  const [error, setError] = useState('');
  const [buying, setBuying] = useState<SaleCourse | null>(null);
  const [orderToken, setOrderToken] = useState(() => hashParams(window.location.hash).get('order'));
  const failedReturn = hashParams(window.location.hash).get('payment') === 'failed';

  useEffect(() => {
    getJson<{ courses: SaleCourse[] }>('/api/courses')
      .then((r) => setCourses(r.courses))
      .catch((e) => setError(networkErrorMessage(e)));
  }, []);

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [orderToken]);

  // Follow the address bar (e.g. the "Enroll Online" link pressed while a result is showing)
  useEffect(() => {
    const onHash = () => setOrderToken(hashParams(window.location.hash).get('order'));
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  return (
    <div className="font-bangla min-h-screen bg-cream text-ink">
      <header className="border-b border-ink/10 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-4 sm:px-6">
          <a href="#home" className="flex items-center gap-2 font-semibold text-ink/70 hover:text-shonar">
            <ArrowLeft className="h-5 w-5" aria-hidden="true" /> সম্ভাবনা ইনোভেশন হাব
          </a>
          <a href="/learn/" className="brand-button-secondary px-4 py-2 text-sm">
            <LogIn className="h-4 w-4" aria-hidden="true" /> লার্নিং পোর্টাল
          </a>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-4 py-8 sm:px-6 sm:py-12">
        {orderToken ? (
          <OrderResultView token={orderToken} onBack={() => { setOrderToken(null); window.history.replaceState(null, '', '#enroll'); }} />
        ) : (
          <>
            <div className="max-w-3xl">
              <p className="pill bg-mint text-shonar"><BookOpen className="h-4 w-4" aria-hidden="true" /> অনলাইনে ভর্তি</p>
              <h1 className="mt-4 text-3xl font-bold leading-tight sm:text-4xl">আমাদের কোর্সসমূহ</h1>
              <p className="mt-3 text-lg text-ink/70">
                পছন্দের কোর্সে অনলাইনে পেমেন্ট করে ভর্তি হোন। ভর্তি হলেই লার্নিং পোর্টালে ক্লাসের স্লাইড, ভিডিও, ল্যাব ও কুইজ পাবেন, আর কোর্স শেষে অনলাইন যাচাইযোগ্য সার্টিফিকেট।
              </p>
              <p className="mt-2 text-sm text-ink/60">আগে থেকে পোর্টালে অ্যাকাউন্ট থাকলে একই মোবাইল নম্বর ব্যবহার করুন — সব কোর্স একই লগইনে দেখা যাবে।</p>
            </div>

            {failedReturn && (
              <p role="alert" className="mt-6 rounded-2xl bg-red-50 p-4 text-red-800">পেমেন্ট সম্পন্ন হয়নি। আবার চেষ্টা করুন অথবা {HELPLINE} নম্বরে কল করুন।</p>
            )}
            {error && <p role="alert" className="mt-6 rounded-2xl bg-red-50 p-4 text-red-800">{error}</p>}

            {!courses && !error && (
              <div className="flex justify-center py-20"><Loader2 className="h-10 w-10 animate-spin text-shonar" aria-label="লোড হচ্ছে" /></div>
            )}
            {courses && !courses.length && (
              <p className="mt-10 rounded-[2rem] bg-white p-10 text-center text-ink/70 ring-1 ring-ink/10">
                এই মুহূর্তে কোনো কোর্সে অনলাইন ভর্তি চলছে না। বিস্তারিত জানতে {HELPLINE} নম্বরে কল করুন।
              </p>
            )}
            {courses && courses.length > 0 && (
              <div className="mt-10 grid gap-6 md:grid-cols-2 xl:grid-cols-3">
                {courses.map((c) => <CourseCard key={c.slug} course={c} onBuy={() => setBuying(c)} />)}
              </div>
            )}
          </>
        )}
      </main>

      {buying && <BuyDialog course={buying} onClose={() => setBuying(null)} onDone={(token) => { setBuying(null); window.history.replaceState(null, '', `#enroll?order=${token}`); setOrderToken(token); }} />}
    </div>
  );
}

export function CourseCard({ course: c, onBuy, action }: { course: SaleCourse; onBuy: () => void; action?: React.ReactNode }) {
  return (
    <article className="flex flex-col rounded-[2rem] bg-white p-6 shadow-[0_24px_60px_-40px_rgba(14,42,34,0.45)] ring-1 ring-ink/10">
      <h2 className="text-xl font-bold leading-snug">{c.titleBn}</h2>
      <p className="text-sm text-ink/60">{c.title}</p>
      {c.description && <p className="mt-3 text-ink/75">{c.description}</p>}
      <ul className="mt-4 space-y-2 text-sm text-ink/75">
        {c.days ? <li className="flex items-center gap-2"><CalendarDays className="h-4 w-4 text-shonar" aria-hidden="true" /> {toBn(c.days)} দিনের কোর্স</li> : null}
        <li className="flex items-center gap-2"><BookOpen className="h-4 w-4 text-shonar" aria-hidden="true" /> স্লাইড, ভিডিও, ল্যাব ও কুইজ — লার্নিং পোর্টালে</li>
        <li className="flex items-center gap-2"><Award className="h-4 w-4 text-shonar" aria-hidden="true" /> সার্টিফিকেট কোর্স ফি-র মধ্যে অন্তর্ভুক্ত</li>
        {c.batch && <li className="flex items-center gap-2"><Clock className="h-4 w-4 text-shonar" aria-hidden="true" /> ব্যাচ: {c.batch}</li>}
      </ul>
      <div className="mt-auto flex items-end justify-between gap-3 pt-6">
        <p className="text-3xl font-bold text-shonar">{taka(c.price)}</p>
        {action ?? (
          <button type="button" className="brand-button-primary px-6" onClick={onBuy}>
            {c.price > 0 ? 'ভর্তি হোন' : 'ফ্রি ভর্তি'}
          </button>
        )}
      </div>
    </article>
  );
}

/**
 * The two ways to join a paid course, same as the free course form: pay online now, or
 * register only and pay at the centre (staff confirm the cash, then the student is enrolled).
 * Both are submit buttons so the form's own checks run; `choose` says which one was pressed.
 */
export function PayChoice({ total, onlinePayment, busy, disabled = false, choose, phone = HELPLINE }: {
  total: number;
  onlinePayment: boolean;
  busy: '' | 'pay' | 'register';
  disabled?: boolean;
  choose: (payCash: boolean) => void;
  phone?: string;
}) {
  if (total <= 0) {
    return (
      <button type="submit" onClick={() => choose(false)} disabled={disabled || busy !== ''} className="brand-button-green w-full py-4 text-lg disabled:cursor-not-allowed disabled:opacity-60">
        {busy ? <><Loader2 size={20} className="animate-spin" aria-hidden /> সংরক্ষণ হচ্ছে…</> : 'ফ্রি ভর্তি নিশ্চিত করুন'}
      </button>
    );
  }
  return (
    <div className="space-y-3 pt-1">
      <button type="submit" onClick={() => choose(false)} disabled={disabled || busy !== '' || !onlinePayment} className="brand-button-green w-full py-4 text-lg disabled:cursor-not-allowed disabled:opacity-60">
        {busy === 'pay' ? <><Loader2 size={20} className="animate-spin" aria-hidden /> পেমেন্ট পেজে নেওয়া হচ্ছে…</> : <>অনলাইনে পেমেন্ট করুন — {tk(total)}</>}
      </button>
      {!onlinePayment && <p className="text-center text-sm text-ink/70">অনলাইন পেমেন্ট সাময়িকভাবে বন্ধ আছে — রেজিস্ট্রেশন করে সেন্টারে ফি দিন অথবা {toBn(phone)} নম্বরে কল করুন।</p>}
      <button type="submit" onClick={() => choose(true)} disabled={disabled || busy !== ''} className="brand-button-secondary w-full py-3.5 disabled:cursor-not-allowed disabled:opacity-60">
        {busy === 'register' ? <><Loader2 size={18} className="animate-spin" aria-hidden /> সংরক্ষণ হচ্ছে…</> : 'শুধু রেজিস্ট্রেশন করুন (সেন্টারে পেমেন্ট)'}
      </button>
      <p className="text-center text-xs text-ink/55">সেন্টারে ফি পরিশোধ নিশ্চিত হলে কোর্সে যুক্ত করা হবে ও লগইন তথ্য দেওয়া হবে।</p>
    </div>
  );
}

/**
 * Buy a course: name + mobile (website) or the logged-in student (portal), optional coupon.
 * The price shown comes from the server's quote; the server checks it again on buying.
 */
export function BuyDialog({ course, onClose, onDone, portal = false, campaign, onlinePayment = true }: {
  course: SaleCourse;
  onClose: () => void;
  onDone: (token: string) => void;
  portal?: boolean;
  /** Buy through a campaign (offer price + its coupons), e.g. from the Offers page */
  campaign?: { slug: string; quote: Quote };
  /** Off: only "register, pay at the centre" works for paid courses */
  onlinePayment?: boolean;
}) {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [website, setWebsite] = useState('');
  const [busy, setBusy] = useState<'' | 'pay' | 'register'>('');
  const payCashRef = useRef(false);
  const [error, setError] = useState('');
  const [quote, setQuote] = useState<Quote | null>(campaign?.quote ?? null);
  const [coupon, setCoupon] = useState('');
  const base = campaign
    ? `/api/campaigns/${encodeURIComponent(campaign.slug)}`
    : portal ? `/api/lms/shop/${encodeURIComponent(course.slug)}` : `/api/courses/${encodeURIComponent(course.slug)}`;
  const headers = portal ? { 'X-LMS': '1' } : undefined;
  const total = quote?.final ?? course.price;

  const applyCoupon = async (code: string) => {
    try {
      const q = await getJson<Quote>(`${base}/quote`, { method: 'POST', headers, body: JSON.stringify({ coupon: code }) });
      if (q.couponError) return q.couponError;
      setQuote(q);
      setCoupon(code);
      return null;
    } catch (e) {
      return networkErrorMessage(e);
    }
  };

  // payCash: "register only, pay at the centre" — staff confirm the cash, then the student is enrolled
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const payCash = payCashRef.current && total > 0;
    setBusy(payCash ? 'register' : 'pay');
    setError('');
    try {
      const out = await getJson<{ token: string; checkoutUrl?: string; free?: boolean }>(`${base}/buy`, {
        method: 'POST',
        headers,
        body: JSON.stringify(portal ? { coupon, payCash } : { name, phone, email, website, coupon, payCash, ...(campaign ? { from: 'offers' } : {}) }),
      });
      if (out.checkoutUrl) {
        window.location.href = out.checkoutUrl;
        return;
      }
      onDone(out.token);
    } catch (err) {
      setError(networkErrorMessage(err));
      setBusy('');
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-ink/50 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-labelledby="buy-title">
      <form onSubmit={submit} className="w-full max-w-md rounded-t-[2rem] bg-white p-6 shadow-2xl sm:rounded-[2rem] sm:p-8">
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="text-sm font-semibold text-shonar">ভর্তি ফর্ম</p>
            <h2 id="buy-title" className="text-xl font-bold leading-snug">{course.titleBn}</h2>
          </div>
          <button type="button" className="rounded-full p-2 hover:bg-mint" onClick={onClose} aria-label="বন্ধ করুন"><X className="h-5 w-5" /></button>
        </div>
        {!portal && (
          <>
            <label className="mt-6 block">
              <span className="mb-1.5 block text-sm font-semibold">আপনার নাম</span>
              <input className="form-field" value={name} onChange={(e) => setName(e.target.value)} maxLength={100} required autoComplete="name" autoFocus />
            </label>
            <label className="mt-4 block">
              <span className="mb-1.5 block text-sm font-semibold">মোবাইল নম্বর (এটাই আপনার লগইন)</span>
              <input className="form-field" value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="tel" placeholder="01XXXXXXXXX" maxLength={14} required autoComplete="tel" />
            </label>
            <label className="mt-4 block">
              <span className="mb-1.5 block text-sm font-semibold">ইমেইল <span className="font-normal text-ink/55">(ঐচ্ছিক)</span></span>
              <input className="form-field" type="email" value={email} onChange={(e) => setEmail(e.target.value)} inputMode="email" placeholder="you@example.com" maxLength={254} autoComplete="email" autoCapitalize="none" spellCheck={false} />
              <span className="mt-1 block text-xs text-ink/60">দিলে ভর্তির কনফার্মেশন ও লগইন তথ্য (PIN) ইমেইলে পাবেন</span>
            </label>
            {/* Honeypot for bots: hidden from people */}
            <input type="text" name="website" value={website} onChange={(e) => setWebsite(e.target.value)} tabIndex={-1} autoComplete="off" className="hidden" aria-hidden="true" />
          </>
        )}
        {(campaign ? campaign.quote.final > 0 || quote?.coupon : course.price > 0) && (
          <div className="mt-5">
            <CouponInput applied={quote?.coupon ?? null} onApply={applyCoupon} onRemove={() => { setQuote(campaign?.quote ?? null); setCoupon(''); }} disabled={busy !== ''} />
          </div>
        )}
        <div className="mt-5 rounded-2xl bg-cream p-4">
          {quote && quote.discount > 0 && (
            <p className="mb-2 flex justify-between text-sm"><span className="text-ink/60">কোর্স ফি</span><span className="line-through">{tk(quote.listPrice)}</span></p>
          )}
          {quote?.offerPrice !== null && quote?.offerPrice !== undefined && (
            <p className="mb-2 flex justify-between text-sm text-shonar"><span>অফার ছাড়</span><span>− {tk(quote.listPrice - quote.offerPrice)}</span></p>
          )}
          {quote?.coupon && (
            <p className="mb-2 flex justify-between text-sm text-shonar"><span>কুপন {quote.coupon.code}</span><span>− {tk(quote.coupon.saved)}</span></p>
          )}
          <p className="flex items-center justify-between">
            <span className="text-ink/70">মোট</span>
            <span className="text-2xl font-bold text-shonar">{tk(total)}</span>
          </p>
        </div>
        {course.price > 0 && (
          <p className="mt-3 flex items-start gap-2 text-xs text-ink/60">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-shonar" aria-hidden="true" /> পেমেন্ট হবে শিওরপে (shurjoPay)-এর নিরাপদ পেজে — বিকাশ, নগদ, রকেট বা কার্ড দিয়ে।
          </p>
        )}
        {error && <p role="alert" className="mt-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p>}
        <div className="mt-6">
          <PayChoice total={total} onlinePayment={onlinePayment} busy={busy} choose={(cash) => { payCashRef.current = cash; }} />
        </div>
      </form>
    </div>
  );
}

/** What happened to a purchase; a new student's PIN is shown here once. */
export function OrderResultView({ token, onBack, portal = false }: { token: string; onBack: () => void; portal?: boolean }) {
  const [order, setOrder] = useState<OrderResult | null>(null);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    getJson<OrderResult>(`/api/courses/orders/${encodeURIComponent(token)}`)
      .then(setOrder)
      .catch((e) => setError(networkErrorMessage(e)));
  }, [token]);

  if (error) return <div className="mx-auto max-w-xl rounded-[2rem] bg-white p-8 text-center ring-1 ring-ink/10"><p className="text-red-800">{error}</p><button type="button" className="brand-button-secondary mt-5" onClick={onBack}>ফিরে যান</button></div>;
  if (!order) return <div className="flex justify-center py-20"><Loader2 className="h-10 w-10 animate-spin text-shonar" aria-label="লোড হচ্ছে" /></div>;

  const paid = order.status === 'paid';
  const login = order.login;
  return (
    <section className="mx-auto max-w-xl rounded-[2rem] bg-white p-6 text-center shadow-[0_24px_60px_-40px_rgba(14,42,34,0.45)] ring-1 ring-ink/10 sm:p-10">
      {paid ? <CheckCircle2 className="mx-auto h-16 w-16 text-shonar" aria-hidden="true" /> : order.status === 'initiated' || order.status === 'cash_due' ? <Clock className="mx-auto h-16 w-16 text-sunrise-deep" aria-hidden="true" /> : <XCircle className="mx-auto h-16 w-16 text-red-600" aria-hidden="true" />}
      <h1 className="mt-4 text-2xl font-bold">
        {paid ? 'ভর্তি সম্পন্ন হয়েছে!' : order.status === 'cash_due' ? 'রেজিস্ট্রেশন সম্পন্ন হয়েছে' : order.status === 'initiated' ? 'পেমেন্ট যাচাই হচ্ছে' : 'পেমেন্ট সম্পন্ন হয়নি'}
      </h1>
      <p className="mt-2 text-lg font-semibold">{order.course.titleBn}</p>
      <p className="text-sm text-ink/60">ব্যাচ {order.batch}{order.amount > 0 ? ` · ${taka(order.amount)}` : ''}</p>

      {paid && !portal && login && (
        <div className="mt-6 rounded-2xl bg-mint p-5 text-left">
          <p className="flex items-center gap-2 font-bold"><KeyRound className="h-5 w-5 text-shonar" aria-hidden="true" /> লার্নিং পোর্টালে লগইন</p>
          <p className="mt-3 flex justify-between"><span className="text-ink/70">মোবাইল</span><span className="font-semibold">{login.phone}</span></p>
          {login.pin ? (
            <>
              <p className="mt-2 flex items-center justify-between"><span className="text-ink/70">PIN</span><span className="rounded-lg bg-ink px-3 py-1 font-mono text-xl tracking-[0.3em] text-white">{login.pin}</span></p>
              <p className="mt-3 rounded-xl bg-white p-3 text-sm font-semibold text-red-700">PIN টি এখনই লিখে রাখুন বা স্ক্রিনশট নিন — এটি আর দেখানো হবে না।</p>
              <button type="button" className="brand-button-secondary mt-3 w-full py-2 text-sm" onClick={() => navigator.clipboard.writeText(`মোবাইল: ${login.phone}\nPIN: ${login.pin}\n${window.location.origin}/learn/`).then(() => setCopied(true))}>
                {copied ? 'কপি হয়েছে ✓' : 'লগইন তথ্য কপি করুন'}
              </button>
            </>
          ) : login.emailedTo ? (
            <p className="mt-2 flex items-start gap-2 rounded-xl bg-white p-3 text-sm text-ink/80"><Mail className="mt-0.5 h-4 w-4 shrink-0 text-shonar" aria-hidden="true" /> আপনার PIN ও লগইন তথ্য <b>{login.emailedTo}</b> ঠিকানায় ইমেইল করা হয়েছে। ইনবক্সে না পেলে স্প্যাম ফোল্ডার দেখুন।</p>
          ) : login.existing ? (
            <p className="mt-2 text-sm text-ink/75">আপনার আগে থেকেই অ্যাকাউন্ট আছে — আগের PIN দিয়ে লগইন করুন। নতুন কোর্সটি ড্যাশবোর্ডে দেখা যাবে।</p>
          ) : (
            <p className="mt-2 text-sm text-ink/75">PIN আগেই একবার দেখানো হয়েছে। ভুলে গেলে লগইন পেজে “PIN ভুলে গেছেন?” চাপুন (ইমেইল যুক্ত থাকলে), অথবা {HELPLINE} নম্বরে কল করুন।</p>
          )}
        </div>
      )}
      {paid && portal && <p className="mt-6 rounded-2xl bg-mint p-4">নতুন কোর্সটি এখন আপনার ড্যাশবোর্ডে আছে।</p>}
      {order.status === 'cash_due' && (
        <div className="mt-6 rounded-2xl bg-sunrise/20 p-5 text-left">
          <p className="font-bold">সেন্টারে {taka(order.amount)} ফি পরিশোধ করুন</p>
          {order.orderId && <p className="mt-2 flex justify-between gap-3 text-sm"><span className="text-ink/70">রেজিস্ট্রেশন নম্বর</span><span className="font-mono font-semibold">{order.orderId}</span></p>}
          <p className="mt-3 text-sm text-ink/75">ফি পরিশোধ নিশ্চিত হলেই আপনাকে কোর্সে যুক্ত করা হবে{portal ? ' — কোর্সটি ড্যাশবোর্ডে চলে আসবে।' : ' এবং লার্নিং পোর্টালের লগইন তথ্য দেওয়া হবে (ইমেইল দিলে ইমেইলেও পাবেন)।'}</p>
          <p className="mt-2 text-sm text-ink/75">ঠিকানা: ৭৫৬ আয়শা টাওয়ার (৪র্থ তলা), শেওড়াপাড়া, মিরপুর, ঢাকা · {HELPLINE}</p>
        </div>
      )}
      {order.status === 'initiated' && <p className="mt-6 text-ink/70">পেমেন্ট শেষ হলে কিছুক্ষণ পর পেজটি রিফ্রেশ করুন। সমস্যা হলে {HELPLINE} নম্বরে কল করুন।</p>}
      {(order.status === 'failed' || order.status === 'cancelled') && <p className="mt-6 text-ink/70">টাকা কাটা হয়ে থাকলে {HELPLINE} নম্বরে কল করুন, আমরা যাচাই করে ভর্তি নিশ্চিত করব।</p>}

      <div className="mt-8 flex flex-wrap justify-center gap-3">
        {paid && !portal && <a href="/learn/" className="brand-button-primary px-6"><LogIn className="h-5 w-5" aria-hidden="true" /> পোর্টালে লগইন করুন</a>}
        {paid && portal && <a href="#/" className="brand-button-primary px-6">ড্যাশবোর্ডে যান</a>}
        <button type="button" className="brand-button-secondary px-6" onClick={onBack}>{paid || order.status === 'cash_due' ? 'অন্য কোর্স দেখুন' : 'আবার চেষ্টা করুন'}</button>
        {!paid && <a href={`tel:${HELPLINE}`} className="brand-button-secondary px-6"><Phone className="h-4 w-4" aria-hidden="true" /> কল করুন</a>}
      </div>
    </section>
  );
}
