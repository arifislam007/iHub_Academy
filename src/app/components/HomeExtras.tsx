import { useState } from 'react';
import { BadgeCheck, ChevronDown, MessageCircle, Phone, Search } from 'lucide-react';
import { VERIFY_HASH } from '../lib/freeCourse';
import { useSiteSettings } from '../lib/siteSettings';

// Answers describe how the site and the learning portal actually work today
const faqs = [
  {
    q: 'How do I enroll?',
    a: 'Courses marked "Enroll online" and every running offer can be paid for right on this site through shurjoPay (bKash, Nagad, Rocket or card). For any other course, send the enquiry form below, call the helpline or visit the hub and our admission team will help you.',
  },
  {
    q: 'Is the free computer course really free?',
    a: 'Yes. The 7-day Free Computer Course only asks a small admission fee to confirm your seat, and seats are limited for every batch. An online-verifiable certificate is optional.',
  },
  {
    q: 'What happens after I pay online?',
    a: 'You are enrolled straight away and get a mobile number + PIN login for the learning portal, where the slides, videos, labs and quizzes of your course are waiting.',
  },
  {
    q: 'Do I get a certificate?',
    a: 'Yes. For online courses the certificate is included in the course fee. Every certificate has a number that anyone can check on our verification page.',
  },
  {
    q: 'Can I use a coupon code?',
    a: 'Yes. Enter it in the admission form before paying and the price is recalculated straight away.',
  },
  {
    q: 'Can I take more than one course?',
    a: 'Yes. Use the same mobile number for every course and you will see all of them with one login on the learning portal.',
  },
];

/** Home page: frequently asked questions and the certificate check. */
export function HomeExtras() {
  const [no, setNo] = useState('');
  const site = useSiteSettings();
  const HELPLINE = site.helpline;
  const WHATSAPP_NUMBER = site.whatsapp;

  const verify = (e: React.FormEvent) => {
    e.preventDefault();
    const n = no.trim();
    window.location.hash = n ? `${VERIFY_HASH}?no=${encodeURIComponent(n)}` : VERIFY_HASH;
  };

  return (
    <section id="faq" aria-labelledby="faq-title" className="section-pad">
      <div className="section-shell grid gap-10 lg:grid-cols-[1.3fr_0.9fr] lg:gap-14">
        <div>
          <span className="section-eyebrow mb-5">Good to know</span>
          <h2 id="faq-title" className="section-title">Frequently asked <span className="highlight">questions</span></h2>
          <div className="mt-8 space-y-3">
            {faqs.map((f) => (
              <details key={f.q} className="group rounded-2xl bg-white ring-1 ring-ink/10 open:ring-shonar/40">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-4 p-5 font-semibold text-ink [&::-webkit-details-marker]:hidden">
                  {f.q}
                  <ChevronDown size={18} className="shrink-0 text-shonar transition-transform group-open:rotate-180" aria-hidden="true" />
                </summary>
                <p className="px-5 pb-5 leading-7 text-ink/75">{f.a}</p>
              </details>
            ))}
          </div>
        </div>

        <div className="space-y-5 lg:pt-24">
          <form onSubmit={verify} className="rounded-[2rem] bg-shonar p-6 text-white md:p-8">
            <div className="icon-tile bg-sunrise text-ink"><BadgeCheck size={22} /></div>
            <h3 className="mt-4 text-2xl font-semibold">Verify a certificate</h3>
            <p className="mt-2 text-white/80">Employers and students can check any Sombhabona iHub certificate by its number.</p>
            <label htmlFor="verify-no" className="sr-only">Certificate number</label>
            <div className="mt-5 flex gap-2">
              <input
                id="verify-no"
                value={no}
                onChange={(e) => setNo(e.target.value)}
                placeholder="SIH-26-XXXXXXXX"
                className="min-w-0 flex-1 rounded-full border-0 bg-white px-4 py-3 text-ink placeholder:text-ink/40 focus:outline-none focus:ring-2 focus:ring-sunrise"
              />
              <button type="submit" className="flex shrink-0 items-center gap-1.5 rounded-full bg-sunrise px-5 py-3 font-bold text-ink hover:bg-sunrise/90">
                <Search size={16} aria-hidden="true" /> Check
              </button>
            </div>
          </form>

          <div className="rounded-[2rem] bg-white p-6 ring-1 ring-ink/10 md:p-8">
            <h3 className="text-xl font-semibold text-ink">Still have a question?</h3>
            <p className="mt-2 text-ink/70">Our admission team is available {site.officeHours}.</p>
            <div className="mt-5 flex flex-wrap gap-3">
              <a href={`tel:${HELPLINE}`} className="brand-button-primary px-5 py-2.5 text-sm"><Phone size={16} /> {HELPLINE}</a>
              {WHATSAPP_NUMBER && (
                <a href={`https://wa.me/${WHATSAPP_NUMBER}`} target="_blank" rel="noopener noreferrer" className="brand-button-secondary px-5 py-2.5 text-sm"><MessageCircle size={16} /> WhatsApp</a>
              )}
              <a href="/contact" className="brand-button-secondary px-5 py-2.5 text-sm">Send a message</a>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

/** Phones: a call (or WhatsApp, once its number is set) button that stays in reach. */
export function FloatingContact() {
  const site = useSiteSettings();
  const HELPLINE = site.helpline;
  const WHATSAPP_NUMBER = site.whatsapp;
  const wa = Boolean(WHATSAPP_NUMBER);
  return (
    <a
      href={wa ? `https://wa.me/${WHATSAPP_NUMBER}` : `tel:${HELPLINE}`}
      {...(wa ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
      className="fixed bottom-6 left-4 z-40 flex items-center gap-2 rounded-full bg-sunrise px-4 py-3 text-sm font-bold text-ink shadow-[0_14px_30px_-10px_rgba(14,42,34,0.6)] ring-4 ring-cream lg:hidden"
      aria-label={wa ? 'Chat on WhatsApp' : `Call ${HELPLINE}`}
    >
      {wa ? <MessageCircle size={18} aria-hidden="true" /> : <Phone size={18} aria-hidden="true" />}
      {wa ? 'WhatsApp' : 'Call us'}
    </a>
  );
}
