import { useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Award,
  BadgeCheck,
  CalendarDays,
  CheckCircle2,
  CircleAlert,
  Clock,
  Cpu,
  FileText,
  Globe,
  GraduationCap,
  Keyboard,
  Languages,
  Loader2,
  MapPin,
  Monitor,
  Phone,
  ShieldCheck,
  Timer,
  Users,
  Wallet,
  XCircle,
} from 'lucide-react';
import {
  apiBase,
  hashParams,
  HELPLINE,
  networkErrorMessage,
  toBn,
  VERIFY_HASH,
} from '../lib/freeCourse';
import { trackPixel, trackPurchaseOnce } from '../lib/metaPixel';

export type Stats = {
  startDate: string | null;
  endDate: string | null;
  classTime: string;
  orientationTime: string;
  admissionOpen: boolean;
  seatsTotal: number;
  seatsTaken: number;
  seatsLeft: number;
  admissionFee: number;
  certificateFee: number;
  onlinePayment: boolean;
};

type Outcome =
  | { kind: 'registered'; regNo: string; existing: boolean; admissionPaid: boolean; seatsFull: boolean }
  | { kind: 'payment'; status: 'paid' | 'pending' | 'cancelled' | 'failed'; regNo: string | null };

export const ADMISSION_FEE = 200;
export const CERTIFICATE_FEE = 100;
const DEFAULT_SEATS = 24;
const DEFAULT_CLASS_TIME = `সকাল ${toBn(10)}টা – দুপুর ${toBn(12)}টা`;
const BN_MONTHS = ['জানুয়ারি', 'ফেব্রুয়ারি', 'মার্চ', 'এপ্রিল', 'মে', 'জুন', 'জুলাই', 'আগস্ট', 'সেপ্টেম্বর', 'অক্টোবর', 'নভেম্বর', 'ডিসেম্বর'];

/** "2026-12-17" -> "১৭ ডিসেম্বর ২০২৬" (the batch start date set by the admin) */
export function bnDate(iso: string) {
  const [y, m, d] = iso.split('-').map(Number);
  return `${toBn(d)} ${BN_MONTHS[m - 1]} ${toBn(y)}`;
}

const MODULES = [
  { icon: Monitor, title: 'Basic Computer Literacy' },
  { icon: Cpu, title: 'Computer Hardware' },
  { icon: Monitor, title: 'Operating System & Software' },
  { icon: Keyboard, title: 'English Typing' },
  { icon: Languages, title: 'বাংলা টাইপিং (Avro & Bijoy)' },
  { icon: FileText, title: 'Microsoft Word' },
  { icon: Globe, title: 'E-mail, Web Browsing & Digital Safety' },
];

const ASSET_COURSES = [
  'Graphic Design for Freelancing',
  'Digital Marketing for Freelancing',
  'IT Support and Service',
  'Web Development and Design',
];

const LOCATIONS = [
  'শেওড়াপাড়া',
  'কাজীপাড়া',
  'মিরপুর-১',
  'মিরপুর-২',
  'মিরপুর-১০',
  'মিরপুর-১১',
  'মিরপুর-১২',
  'মিরপুর-১৩/১৪',
  'পল্লবী',
  'কাফরুল',
  'আগারগাঁও',
  'ইব্রাহিমপুর',
  'মোহাম্মদপুর',
  'আদাবর',
];
const OTHER_LOCATION = 'অন্যান্য';

export function scrollToForm() {
  document.getElementById('fc-register')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function readPaymentOutcome(): Outcome | null {
  const params = hashParams(window.location.hash);
  const status = params.get('payment');
  if (status !== 'paid' && status !== 'pending' && status !== 'cancelled' && status !== 'failed') return null;
  return { kind: 'payment', status, regNo: params.get('reg') };
}

export function FreeComputerCourse() {
  const [stats, setStats] = useState<Stats | null>(null);
  useEffect(() => {
    document.title = 'ফ্রি কম্পিউটার প্রশিক্ষণ | Sombhabona iHub';
    window.scrollTo(0, 0);
    fetch(`${apiBase}/api/free-course/stats`, { signal: AbortSignal.timeout(10000) })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: Stats | null) => data && setStats(data))
      .catch(() => {});
  }, []);

  const seatsTotal = stats?.seatsTotal ?? DEFAULT_SEATS;
  const seatsLeft = stats?.seatsLeft;
  const admissionClosed = stats?.admissionOpen === false;
  const startLabel = stats ? (stats.startDate ? bnDate(stats.startDate) : 'শীঘ্রই জানানো হবে') : '…';

  return (
    <div className="font-bangla min-h-screen bg-cream text-ink">
      {/* Top bar */}
      <header className="sticky top-0 z-40 border-b border-ink/10 bg-cream/90 backdrop-blur-xl">
        <div className="section-shell flex h-16 items-center justify-between gap-3">
          <a href="#home" className="flex items-center gap-2 font-bold text-shonar">
            <GraduationCap size={26} aria-hidden />
            <span className="leading-tight">
              Sombhabona
              <span className="block text-xs font-semibold text-ink/70">Innovation Hub</span>
            </span>
          </a>
          <div className="flex items-center gap-2">
            <a href={`tel:${HELPLINE}`} className="hidden items-center gap-2 text-sm font-semibold text-ink/75 hover:text-shonar sm:flex">
              <Phone size={16} aria-hidden /> {toBn(HELPLINE)}
            </a>
            <button type="button" onClick={scrollToForm} className="brand-button-primary px-4 py-2 text-sm">
              ভর্তি হন
            </button>
          </div>
        </div>
      </header>

      <main>
        {/* Hero */}
        <section className="bg-shonar text-white">
          <div className="section-shell grid gap-10 py-12 md:py-16 lg:grid-cols-[1.3fr_0.7fr] lg:items-center">
            <div>
              <span className={`inline-flex rounded-full px-4 py-1.5 text-sm font-bold ${admissionClosed ? "bg-white/90 text-red-700" : "bg-sunrise text-ink"}`}>{admissionClosed ? "ভর্তি এখন বন্ধ" : "ভর্তি চলছে!"}</span>
              <h1 className="mt-5 text-5xl font-bold leading-tight text-sunrise md:text-6xl">ফ্রি কম্পিউটার প্রশিক্ষণ</h1>
              <p className="mt-4 text-2xl font-semibold md:text-3xl">
                প্রশিক্ষণ সম্পূর্ণ ফ্রি — শুধু ভর্তি ফি {toBn(ADMISSION_FEE)} টাকা
              </p>
              <p className="mt-4 max-w-2xl text-lg leading-8 text-white/85">
                মাত্র {toBn(7)} দিনের বেসিক কম্পিউটার প্রশিক্ষণে শিখুন প্রয়োজনীয় কম্পিউটার দক্ষতা এবং নিজেকে প্রস্তুত করুন ভবিষ্যৎ কর্মসংস্থানের জন্য।
              </p>

              <dl className="mt-7 grid gap-3 sm:grid-cols-3">
                {[
                  { icon: CalendarDays, label: 'ওরিয়েন্টেশন ক্লাস', value: startLabel },
                  { icon: Clock, label: 'সময়', value: stats?.classTime || DEFAULT_CLASS_TIME },
                  { icon: Timer, label: 'মেয়াদ', value: `${toBn(7)} দিন` },
                ].map((item) => (
                  <div key={item.label} className="rounded-2xl bg-white/10 p-4 ring-1 ring-white/20">
                    <dt className="flex items-center gap-2 text-sm text-white/80">
                      <item.icon size={16} aria-hidden /> {item.label}
                    </dt>
                    <dd className="mt-1 text-lg font-bold">{item.value}</dd>
                  </div>
                ))}
              </dl>

              <div className="mt-8 flex flex-wrap gap-3">
                <button type="button" onClick={scrollToForm} className="brand-button-primary px-7 py-3.5 text-lg">
                  এখনই ভর্তি হন <ArrowRight size={20} aria-hidden />
                </button>
                <a href={`tel:${HELPLINE}`} className="inline-flex items-center gap-2 rounded-full border-2 border-white/40 px-6 py-3 font-semibold transition hover:bg-white/10">
                  <Phone size={18} aria-hidden /> কল করুন
                </a>
              </div>
            </div>

            <SeatCard seatsTotal={seatsTotal} seatsLeft={seatsLeft} />
          </div>
        </section>

        {/* Curriculum */}
        <section className="py-14 md:py-20">
          <div className="section-shell">
            <h2 className="text-3xl font-bold text-shonar md:text-4xl">{toBn(7)} দিনের প্রশিক্ষণে যা যা শেখানো হবে</h2>
            <ul className="mt-8 grid gap-3 md:grid-cols-2">
              {MODULES.map((m, i) => (
                <li
                  key={m.title}
                  className={`flex items-center gap-4 rounded-2xl border border-shonar/30 bg-white p-4 ${i === MODULES.length - 1 ? 'md:col-span-2' : ''}`}
                >
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-shonar font-bold text-white">
                    {toBn(i + 1)}
                  </span>
                  <span className="text-lg font-semibold">{m.title}</span>
                  <m.icon size={20} className="ml-auto text-shonar/60" aria-hidden />
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* Fees */}
        <section className="bg-sunrise/90 py-14 md:py-16">
          <div className="section-shell">
            <div className="grid gap-4 md:grid-cols-3">
              <FeeCard icon={Users} label="প্রতি ব্যাচে মাত্র" value={`${toBn(seatsTotal)}টি আসন`} />
              <FeeCard icon={Wallet} label="ভর্তি ফি" value={`${toBn(ADMISSION_FEE)} টাকা`} note="প্রশিক্ষণ সম্পূর্ণ ফ্রি" />
              <FeeCard
                icon={Award}
                label="অফিসিয়াল ডিজিটাল সার্টিফিকেট (ঐচ্ছিক)"
                value={`${toBn(CERTIFICATE_FEE)} টাকা`}
                note="সার্টিফিকেট নম্বর দিয়ে যেকোনো সময় অনলাইনে যাচাই করা যাবে"
              />
            </div>
            <p className="mx-auto mt-8 max-w-3xl text-center text-lg font-semibold leading-8">
              {toBn(7)} দিন শেষে নির্বাচিত শিক্ষার্থীরা পাবেন সরকারি প্রকল্পের আওতায় {toBn(3)} মাসের ফ্রি প্রশিক্ষণের সুযোগ এবং{' '}
              {toBn('10,500')} টাকা ভাতা। আসন সীমিত, আগে আসলে আগে সুযোগ!
            </p>
          </div>
        </section>

        {/* ASSET / NSDA next step */}
        <section className="bg-ink py-14 text-white md:py-20">
          <div className="section-shell grid gap-10 lg:grid-cols-2 lg:items-center">
            <div>
              <span className="section-eyebrow-dark">NSDA · ASSET Project</span>
              <h2 className="mt-4 text-3xl font-bold leading-snug md:text-4xl">
                সরকারি খরচে স্কিল শিখুন, তাও একদম ফ্রি!
              </h2>
              <p className="mt-4 text-lg leading-8 text-white/80">
                ভাবুন তো, কোনো কোর্স ফি ছাড়াই নতুন স্কিল শিখছেন, আর কোর্স শেষে সরকার আপনাকে দিচ্ছে{' '}
                <strong className="text-sunrise">{toBn('10,500')} ৳ ভাতা!</strong> বেসিক কোর্স শেষে নির্বাচিতরা NSDA-এর অধীনে ASSET Project-এর এই কোর্সগুলোতে সুযোগ পাবেন।
              </p>
              <ul className="mt-6 space-y-2 text-white/85">
                {['কোর্স ফি ০ ৳, একদম ফ্রি', 'ঘরে বসেই ফ্রিল্যান্সিং শুরু করার সুযোগ', 'নতুন স্কিল দিয়ে ইনকামের পথ খুলে যাবে', 'কোর্স শেষে সরকারি ভাতা'].map((t) => (
                  <li key={t} className="flex items-start gap-2">
                    <CheckCircle2 size={20} className="mt-0.5 shrink-0 text-sprout" aria-hidden /> {t}
                  </li>
                ))}
              </ul>
            </div>
            <ul className="grid gap-3 sm:grid-cols-2">
              {ASSET_COURSES.map((c) => (
                <li key={c} className="rounded-2xl bg-white/5 p-5 ring-1 ring-white/15">
                  <BadgeCheck size={24} className="text-sunrise" aria-hidden />
                  <p className="mt-3 text-lg font-semibold">{c}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* Registration */}
        <section id="fc-register" className="scroll-mt-20 bg-mint py-14 md:py-20">
          <div className="section-shell grid gap-10 lg:grid-cols-[0.8fr_1.2fr]">
            <div>
              <h2 className="text-3xl font-bold text-shonar md:text-4xl">রেজিস্ট্রেশন করুন</h2>
              <p className="mt-4 text-lg leading-8 text-ink/75">
                নাম, মোবাইল নম্বর ও এলাকা দিন। চাইলে এখনই অনলাইনে ভর্তি ফি দিন (বিকাশ, নগদ, রকেট, কার্ড), অথবা শুধু রেজিস্ট্রেশন করে ওরিয়েন্টেশনের দিন সেন্টারে ফি দিন।
              </p>
              <ul className="mt-6 space-y-3 text-ink/80">
                <li className="flex gap-3"><ShieldCheck className="shrink-0 text-shonar" aria-hidden /> নিরাপদ পেমেন্ট — shurjoPay</li>
                <li className="flex gap-3"><Users className="shrink-0 text-shonar" aria-hidden /> ভর্তি ফি পরিশোধ করলেই আসন নিশ্চিত হবে</li>
                <li className="flex gap-3"><Award className="shrink-0 text-shonar" aria-hidden /> সার্টিফিকেট পরেও নেওয়া যাবে — একই নম্বর দিয়ে আবার ফর্মটি পূরণ করুন</li>
              </ul>
            </div>

            <FreeCourseRegistration stats={stats} />
          </div>
        </section>

        {/* Verify + address */}
        <section className="py-14 md:py-16">
          <div className="section-shell grid gap-4 md:grid-cols-3">
            <a href={VERIFY_HASH} className="surface-card flex items-start gap-4 p-6 transition hover:-translate-y-0.5 md:col-span-1">
              <BadgeCheck size={28} className="shrink-0 text-shonar" aria-hidden />
              <span>
                <span className="block text-lg font-bold">সার্টিফিকেট যাচাই করুন</span>
                <span className="mt-1 block text-ink/70">সার্টিফিকেট নম্বর দিয়ে যেকোনো সময় যাচাই করুন →</span>
              </span>
            </a>
            <a href={`tel:${HELPLINE}`} className="flex items-start gap-4 rounded-3xl bg-shonar p-6 text-white transition hover:-translate-y-0.5">
              <Phone size={28} className="shrink-0 text-sunrise" aria-hidden />
              <span>
                <span className="block text-sm text-white/80">যোগাযোগ ও রেজিস্ট্রেশন</span>
                <span className="mt-1 block text-2xl font-bold text-sunrise">{toBn(HELPLINE)}</span>
              </span>
            </a>
            <div className="surface-card flex items-start gap-4 p-6">
              <MapPin size={28} className="shrink-0 text-shonar" aria-hidden />
              <span>
                <span className="block text-lg font-bold">প্রশিক্ষণ কেন্দ্রের ঠিকানা</span>
                <span className="mt-1 block text-ink/75">
                  {toBn(756)}, আয়শা টাওয়ার, {toBn(4)}র্থ তলা, শেওড়াপাড়া, মিরপুর, মেট্রো পিলার {toBn(303)}, ঢাকা।
                </span>
              </span>
            </div>
          </div>
        </section>
      </main>

      <footer className="bg-ink py-5 text-center text-sm text-white/85">
        আয়োজনে: সম্ভাবনা ইনোভেশন হাব | <span className="font-semibold text-sunrise">Technology for All, Skills for the Future.</span>
      </footer>
    </div>
  );
}

/**
 * The free-course registration card: name, mobile, area, optional certificate; pay online now or
 * register and pay at the centre. Also shows the result when shurjoPay sends the student back.
 * Used by the original page and by the free-course campaign page.
 */
export function FreeCourseRegistration({ stats }: { stats: Stats | null }) {
  const [outcome, setOutcome] = useState<Outcome | null>(readPaymentOutcome);

  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [location, setLocation] = useState('');
  const [otherLocation, setOtherLocation] = useState('');
  const [certificate, setCertificate] = useState(false);
  const [website, setWebsite] = useState(''); // honeypot
  const [loading, setLoading] = useState<'pay' | 'register' | null>(null);
  const [error, setError] = useState('');
  const payNowRef = useRef(true);

  // Coming back from shurjoPay: show the result and drop the query from the address bar
  useEffect(() => {
    if (outcome?.kind === 'payment') {
      if (outcome.status === 'paid') {
        const key = outcome.regNo || 'unknown';
        let amount = ADMISSION_FEE;
        try {
          amount = Number(sessionStorage.getItem(`fc_checkout_amount_${key}`)) || ADMISSION_FEE;
        } catch {
          // storage blocked: report the admission fee
        }
        trackPurchaseOnce(key, amount);
      }
      window.history.replaceState(null, '', `${window.location.pathname}#free-computer`);
      setTimeout(scrollToForm, 100);
    }
  }, [outcome]);

  const onlinePayment = stats?.onlinePayment ?? true;
  const admissionClosed = stats?.admissionOpen === false;
  // e.g. "১৭ ডিসেম্বর ২০২৬ সকাল ১০টায়" — used in the confirmation messages
  const orientationWhen = stats?.startDate ? `${bnDate(stats.startDate)} ${stats.orientationTime}` : 'ওরিয়েন্টেশনের দিন';
  const total = ADMISSION_FEE + (certificate ? CERTIFICATE_FEE : 0);

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const payNow = payNowRef.current;
    const finalLocation = location === OTHER_LOCATION ? otherLocation.trim() : location;
    if (!finalLocation) {
      setError('আপনার এলাকা নির্বাচন করুন।');
      return;
    }

    setError('');
    setLoading(payNow ? 'pay' : 'register');
    try {
      const res = await fetch(`${apiBase}/api/free-course/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, phone, email, location: finalLocation, payNow, certificate, website }),
        signal: AbortSignal.timeout(30000),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || `রেজিস্ট্রেশন করা যায়নি। আবার চেষ্টা করুন অথবা ${HELPLINE} নম্বরে কল করুন।`);
      }

      if (!data.existing) {
        trackPixel('Lead', { content_name: 'Free Computer Course', value: total, currency: 'BDT' });
      }

      if (payNow && typeof data.checkoutUrl === 'string' && data.checkoutUrl.startsWith('https://')) {
        // Remember the amount so the Purchase event on return carries it
        try {
          if (data.regNo) sessionStorage.setItem(`fc_checkout_amount_${data.regNo}`, String(data.amount ?? total));
        } catch {
          // storage blocked: Purchase falls back to the admission fee
        }
        trackPixel('InitiateCheckout', { content_name: 'Free Computer Course', value: data.amount ?? total, currency: 'BDT' });
        // Keep the spinner while the browser leaves for shurjoPay
        window.location.assign(data.checkoutUrl);
        return;
      }

      setOutcome({
        kind: 'registered',
        regNo: data.regNo,
        existing: Boolean(data.existing),
        admissionPaid: Boolean(data.admissionPaid),
        seatsFull: Boolean(data.seatsFull),
      });
      setLoading(null);
    } catch (err) {
      setError(networkErrorMessage(err));
      setLoading(null);
    }
  };

  return (
            <div className="surface-card p-6 md:p-8">
              {outcome ? (
                <OutcomeCard outcome={outcome} onReset={() => setOutcome(null)} orientationWhen={orientationWhen} />
              ) : (
                <form onSubmit={handleSubmit} noValidate={false} className="space-y-5">
                  {admissionClosed && (
                    <p role="status" className="rounded-2xl border border-amber-300 bg-amber-50 p-4 font-semibold text-amber-900">
                      এই মুহূর্তে ভর্তি বন্ধ আছে। পরের ব্যাচের তথ্যের জন্য {toBn(HELPLINE)} নম্বরে কল করুন।
                    </p>
                  )}
                  <div>
                    <label htmlFor="fc-name" className="mb-1.5 block font-semibold">পূর্ণ নাম *</label>
                    <input
                      id="fc-name"
                      className="form-field"
                      required
                      minLength={2}
                      maxLength={100}
                      autoComplete="name"
                      placeholder="আপনার নাম (ইংরেজিতে লিখলে সার্টিফিকেটে হুবহু থাকবে)"
                      value={name}
                      onChange={(e) => { setName(e.target.value); setError(''); }}
                    />
                  </div>
                  <div>
                    <label htmlFor="fc-phone" className="mb-1.5 block font-semibold">মোবাইল নম্বর *</label>
                    <input
                      id="fc-phone"
                      className="form-field"
                      required
                      type="tel"
                      inputMode="tel"
                      autoComplete="tel"
                      maxLength={16}
                      placeholder="01XXXXXXXXX"
                      value={phone}
                      onChange={(e) => { setPhone(e.target.value); setError(''); }}
                    />
                  </div>
                  <div>
                    <label htmlFor="fc-email" className="mb-1.5 block font-semibold">ইমেইল <span className="font-normal text-ink/55">(ঐচ্ছিক)</span></label>
                    <input
                      id="fc-email"
                      className="form-field"
                      type="email"
                      inputMode="email"
                      autoComplete="email"
                      autoCapitalize="none"
                      spellCheck={false}
                      maxLength={254}
                      placeholder="you@example.com"
                      value={email}
                      onChange={(e) => { setEmail(e.target.value); setError(''); }}
                    />
                    <p className="mt-1 text-sm text-ink/60">দিলে রেজিস্ট্রেশনের কনফার্মেশন ও পরে লার্নিং পোর্টালের লগইন তথ্য ইমেইলে পাবেন</p>
                  </div>
                  <div>
                    <label htmlFor="fc-location" className="mb-1.5 block font-semibold">এলাকা *</label>
                    <select
                      id="fc-location"
                      className="form-field"
                      required
                      value={location}
                      onChange={(e) => { setLocation(e.target.value); setError(''); }}
                    >
                      <option value="" disabled>এলাকা নির্বাচন করুন</option>
                      {LOCATIONS.map((l) => <option key={l} value={l}>{l}</option>)}
                      <option value={OTHER_LOCATION}>{OTHER_LOCATION}</option>
                    </select>
                    {location === OTHER_LOCATION && (
                      <input
                        aria-label="আপনার এলাকা লিখুন"
                        className="form-field mt-2"
                        required
                        maxLength={120}
                        placeholder="আপনার এলাকার নাম লিখুন"
                        value={otherLocation}
                        onChange={(e) => { setOtherLocation(e.target.value); setError(''); }}
                      />
                    )}
                  </div>

                  {/* Honeypot: hidden from people */}
                  <div className="hidden" aria-hidden>
                    <label>Website<input tabIndex={-1} autoComplete="off" value={website} onChange={(e) => setWebsite(e.target.value)} /></label>
                  </div>

                  <label className="flex cursor-pointer items-start gap-3 rounded-2xl border border-shonar/30 bg-mint/50 p-4">
                    <input
                      type="checkbox"
                      className="mt-1 h-5 w-5 accent-[var(--brand-green)]"
                      checked={certificate}
                      onChange={(e) => setCertificate(e.target.checked)}
                    />
                    <span>
                      <span className="font-semibold">অফিসিয়াল ডিজিটাল সার্টিফিকেট চাই (+{toBn(CERTIFICATE_FEE)} টাকা)</span>
                      <span className="mt-1 block text-sm text-ink/70">
                        কোর্স শেষে একটি ইউনিক সার্টিফিকেট নম্বর পাবেন। যে কেউ যেকোনো সময় সেই নম্বর দিয়ে অনলাইনে সার্টিফিকেট যাচাই করতে পারবে।
                      </span>
                    </span>
                  </label>

                  {error && (
                    <div role="alert" className="flex gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-red-700">
                      <CircleAlert size={20} className="mt-0.5 shrink-0" aria-hidden /> {error}
                    </div>
                  )}

                  <div className="space-y-3 pt-1">
                    <button
                      type="submit"
                      onClick={() => { payNowRef.current = true; }}
                      disabled={loading !== null || !onlinePayment || admissionClosed}
                      className="brand-button-green w-full py-4 text-lg disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {loading === 'pay' ? (
                        <><Loader2 size={20} className="animate-spin" aria-hidden /> পেমেন্ট পেজে নেওয়া হচ্ছে…</>
                      ) : (
                        <>অনলাইনে পেমেন্ট করুন — ৳{toBn(total)}</>
                      )}
                    </button>
                    {!onlinePayment && (
                      <p className="text-center text-sm text-ink/70">অনলাইন পেমেন্ট সাময়িকভাবে বন্ধ আছে — রেজিস্ট্রেশন করে সেন্টারে ফি দিন।</p>
                    )}
                    <button
                      type="submit"
                      onClick={() => { payNowRef.current = false; }}
                      disabled={loading !== null || admissionClosed}
                      className="brand-button-secondary w-full py-3.5 disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {loading === 'register' ? (
                        <><Loader2 size={18} className="animate-spin" aria-hidden /> সংরক্ষণ হচ্ছে…</>
                      ) : (
                        'শুধু রেজিস্ট্রেশন করুন (সেন্টারে পেমেন্ট)'
                      )}
                    </button>
                  </div>
                </form>
              )}
            </div>
  );
}

export function SeatCard({ seatsTotal, seatsLeft }: { seatsTotal: number; seatsLeft?: number }) {
  const taken = seatsLeft === undefined ? 0 : seatsTotal - seatsLeft;
  const pct = Math.min(100, Math.round((taken / seatsTotal) * 100));
  return (
    <div className="rounded-3xl bg-white p-6 text-ink shadow-2xl">
      <p className="text-sm font-semibold text-ink/70">এই ব্যাচের আসন</p>
      {seatsLeft === undefined ? (
        <p className="mt-2 text-3xl font-bold text-shonar">মাত্র {toBn(seatsTotal)}টি আসন</p>
      ) : seatsLeft > 0 ? (
        <p className="mt-2 text-3xl font-bold text-shonar">
          আর মাত্র <span className="text-5xl">{toBn(seatsLeft)}</span>টি বাকি
        </p>
      ) : (
        <p className="mt-2 text-3xl font-bold text-red-600">সব আসন পূর্ণ</p>
      )}
      <div
        className="mt-4 h-3 overflow-hidden rounded-full bg-mint"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={seatsTotal}
        aria-valuenow={taken}
        aria-label="পূর্ণ হওয়া আসন"
      >
        <div className="h-full rounded-full bg-sunrise transition-all" style={{ width: `${pct}%` }} />
      </div>
      <p className="mt-2 text-sm text-ink/70">
        মোট {toBn(seatsTotal)}টি আসন{seatsLeft !== undefined && ` · ${toBn(taken)}টি পূর্ণ`}
      </p>
      <button type="button" onClick={scrollToForm} className="brand-button-green mt-5 w-full">
        আসন নিশ্চিত করুন
      </button>
    </div>
  );
}

export function FeeCard({ icon: Icon, label, value, note }: { icon: typeof Users; label: string; value: string; note?: string }) {
  return (
    <div className="rounded-2xl bg-white p-6 text-center shadow-sm">
      <Icon size={26} className="mx-auto text-shonar" aria-hidden />
      <p className="mt-2 font-semibold text-ink/75">{label}</p>
      <p className="mt-1 text-3xl font-bold text-shonar">{value}</p>
      {note && <p className="mt-2 text-sm text-ink/70">{note}</p>}
    </div>
  );
}

function OutcomeCard({ outcome, onReset, orientationWhen }: { outcome: Outcome; onReset: () => void; orientationWhen: string }) {
  const regLine = (regNo: string | null) =>
    regNo && (
      <p className="mt-4 rounded-xl bg-mint p-3 text-center">
        রেজিস্ট্রেশন নম্বর: <strong className="text-xl tracking-wide">{regNo}</strong>
        <span className="block text-sm text-ink/70">নম্বরটি সংরক্ষণ করুন বা স্ক্রিনশট নিন</span>
      </p>
    );

  let icon = <CheckCircle2 size={48} className="text-shonar" aria-hidden />;
  let title = '';
  let body: React.ReactNode = null;

  if (outcome.kind === 'registered') {
    title = outcome.existing ? 'আপনার রেজিস্ট্রেশন আগেই করা আছে' : 'রেজিস্ট্রেশন সফল হয়েছে!';
    body = outcome.admissionPaid ? (
      <p>আপনার ভর্তি ফি পরিশোধ করা আছে। {orientationWhen} ওরিয়েন্টেশন ক্লাসে চলে আসুন।</p>
    ) : outcome.seatsFull ? (
      <p>এই ব্যাচের আসন পূর্ণ হয়ে গেছে। আপনাকে অপেক্ষমাণ তালিকায় রাখা হয়েছে — পরের ব্যাচের জন্য আমরা যোগাযোগ করব।</p>
    ) : (
      <p>
        আসন নিশ্চিত করতে ওরিয়েন্টেশনের আগে সেন্টারে এসে ভর্তি ফি {toBn(ADMISSION_FEE)} টাকা দিন, অথবা এখনই অনলাইনে পেমেন্ট করুন। ভর্তি ফি পরিশোধের ক্রম অনুযায়ী আসন বরাদ্দ হবে।
      </p>
    );
  } else if (outcome.status === 'paid') {
    title = 'পেমেন্ট সফল হয়েছে — আপনার আসন নিশ্চিত!';
    body = <p>{orientationWhen} ওরিয়েন্টেশন ক্লাসে রেজিস্ট্রেশন নম্বরসহ চলে আসুন।</p>;
  } else if (outcome.status === 'pending') {
    icon = <Clock size={48} className="text-sunrise-deep" aria-hidden />;
    title = 'পেমেন্ট যাচাই করা হচ্ছে';
    body = <p>আপনার পেমেন্ট এখনো নিশ্চিত হয়নি। টাকা কেটে থাকলে চিন্তা করবেন না — কিছুক্ষণের মধ্যে আমরা যাচাই করে নেব। প্রয়োজনে {toBn(HELPLINE)} নম্বরে কল করুন।</p>;
  } else {
    icon = <XCircle size={48} className="text-red-600" aria-hidden />;
    title = outcome.status === 'cancelled' ? 'পেমেন্ট বাতিল করা হয়েছে' : 'পেমেন্ট সম্পন্ন হয়নি';
    body = <p>আপনার রেজিস্ট্রেশন সংরক্ষিত আছে। আবার চেষ্টা করতে একই মোবাইল নম্বর দিয়ে ফর্মটি পূরণ করুন, অথবা সেন্টারে এসে ফি দিন।</p>;
  }

  const showPayAgain = outcome.kind === 'payment' ? outcome.status !== 'paid' : !outcome.admissionPaid && !outcome.seatsFull;

  return (
    <div role="status" className="text-center">
      <div className="flex justify-center">{icon}</div>
      <h3 className="mt-3 text-2xl font-bold">{title}</h3>
      <div className="mt-3 leading-7 text-ink/80">{body}</div>
      {regLine(outcome.regNo)}
      <div className="mt-6 flex flex-wrap justify-center gap-3">
        {showPayAgain && (
          <button type="button" onClick={onReset} className="brand-button-green">
            অনলাইনে পেমেন্ট করুন
          </button>
        )}
        <a href={`tel:${HELPLINE}`} className="brand-button-secondary">
          <Phone size={18} aria-hidden /> {toBn(HELPLINE)}
        </a>
      </div>
    </div>
  );
}

export default FreeComputerCourse;
