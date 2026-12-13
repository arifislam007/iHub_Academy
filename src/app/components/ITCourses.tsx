import { Monitor, TrendingUp, Sparkles, Laptop, Terminal, Award, Container, Cloud, ArrowRight, Clock, MapPin, Flame, FileText, CalendarDays } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { useEffect, useState } from 'react';
import { courseHref, enquiryHref, useSiteData } from '../lib/siteData';
import { queryParam } from '../lib/router';
import { tk } from './Pricing';

// The "Advanced Courses" menu link jumps to this section with the advanced tab open.
// The hash covers direct links; the event covers repeat clicks, where the hash doesn't change.
export const ADVANCED_COURSES_HASH = '#advanced-courses';
const OPEN_ADVANCED_EVENT = 'it-courses:open-advanced';

export function openAdvancedCourses() {
  window.dispatchEvent(new Event(OPEN_ADVANCED_EVENT));
}

type Course = {
  title: string;
  description: string;
  duration: string;
  mode?: string;
  schedule?: string;
  icon: typeof Monitor;
  learnMoreHref?: string;
  /** Picks this course in the enquiry form */
  enquiry: string;
  /** Slug of the matching course on the learning portal; while it is on sale, "Enroll" buys it online */
  saleSlug?: string;
};

export function ITCourses() {
  const foundationCourses: Course[] = [
    {
      title: 'Graphic Design & Freelancing',
      enquiry: 'graphic-design',
      description: 'Master Photoshop and design workflows to start freelancing confidently.',
      duration: '2 Months',
      mode: 'Online/Offline',
      icon: Monitor,
    },
    {
      title: 'Digital Marketing & Freelancing',
      enquiry: 'digital-marketing',
      description: 'Learn SEO, ads, and social media strategy for business growth and freelancing.',
      duration: '3 Months',
      mode: 'Online/Offline',
      icon: TrendingUp,
    },
    {
      title: 'AI Integrated Office Course',
      enquiry: 'ai-office',
      description: 'Work smarter in Word, Excel, and PowerPoint using AI tools for writing, data, and presentations.',
      duration: '20 Days',
      schedule: '1.5 hrs/class · 3 days/week',
      icon: Sparkles,
    },
    {
      title: 'Basic Computer Operation with IT Support',
      enquiry: 'basic-computer',
      saleSlug: 'basic-computer-operation',
      description: 'Build confidence with core computer, internet, and office tasks plus hands-on troubleshooting and system support.',
      duration: '25 Days',
      schedule: '1.5 hrs/class · 6 days/week',
      mode: 'Online/Offline',
      icon: Laptop,
    },
  ];

  const advancedCourses: Course[] = [
    {
      title: 'Beginner Linux',
      enquiry: 'linux',
      description: 'Learn Linux fundamentals, shell commands, and server basics through labs.',
      duration: '3 Months',
      mode: 'Online/Offline',
      icon: Terminal,
      learnMoreHref: '/linux_info.html',
    },
    {
      title: 'RHCSA & RHCE Exam Ready Course',
      enquiry: 'rhcsa-rhce',
      description: 'Structured Red Hat certification prep with guided practice and mock tests.',
      duration: '3 Months',
      mode: 'Offline',
      icon: Award,
      learnMoreHref: '/linux_info.html',
    },
    {
      title: 'DevOps & Docker',
      enquiry: 'devops-docker',
      description: 'Ship faster with CI/CD basics, containers, and practical DevOps workflows.',
      duration: '3 Months',
      mode: 'Online/Offline',
      icon: Container,
    },
    {
      title: 'AWS Cloud for Beginner',
      enquiry: 'aws-cloud',
      description: 'Get hands-on with EC2, networking, security, and cloud deployment basics.',
      duration: '2 Months',
      mode: 'Online/Offline',
      icon: Cloud,
    },
  ];

  const tabs = [
    { id: 'foundation', label: 'Foundation', courses: foundationCourses },
    { id: 'advanced', label: 'Advanced & Certification', courses: advancedCourses },
  ] as const;

  const { offers, courses: onSale } = useSiteData();
  const saleOf = (c: Course) => (c.saleSlug ? onSale.find((s) => s.slug === c.saleSlug) : undefined);

  const [active, setActive] = useState<(typeof tabs)[number]['id']>(() => (queryParam('level') === 'advanced' ? 'advanced' : 'foundation'));
  const current = tabs.find((t) => t.id === active)!;

  useEffect(() => {
    const openAdvanced = () => setActive('advanced');
    const onHash = () => {
      if (window.location.hash === ADVANCED_COURSES_HASH) openAdvanced();
    };
    onHash();
    window.addEventListener('hashchange', onHash);
    window.addEventListener(OPEN_ADVANCED_EVENT, openAdvanced);
    return () => {
      window.removeEventListener('hashchange', onHash);
      window.removeEventListener(OPEN_ADVANCED_EVENT, openAdvanced);
    };
  }, []);

  // The chosen level is kept in the address, so Back and shared links open the same tab
  const choose = (id: (typeof tabs)[number]['id']) => {
    setActive(id);
    if (window.location.pathname.replace(/\/+$/, '') === '/courses') {
      window.history.replaceState(null, '', id === 'advanced' ? '/courses?level=advanced' : '/courses');
    }
  };

  // WAI-ARIA tabs: arrow keys / Home / End move between tabs
  const onTabKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, index: number) => {
    let next = -1;
    if (e.key === 'ArrowRight') next = (index + 1) % tabs.length;
    else if (e.key === 'ArrowLeft') next = (index - 1 + tabs.length) % tabs.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = tabs.length - 1;
    if (next < 0) return;
    e.preventDefault();
    choose(tabs[next].id);
    document.getElementById(`it-tab-${tabs[next].id}`)?.focus();
  };

  return (
    <section className="section-pad relative bg-mint" id="it-courses">
      {/* Scroll target for the "Advanced Courses" menu link */}
      <span id="advanced-courses" aria-hidden="true" className="absolute top-0 scroll-mt-[5.5rem]" />
      <div className="section-shell">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          transition={{ duration: 0.6 }}
          className="mb-12 text-center"
        >
          {offers.length > 0 && (
            <a href="/offers" className="pill mb-5 bg-sunrise px-4 py-1.5 text-ink transition-transform hover:scale-105">
              <Flame size={14} />
              Special offers running — see offers
            </a>
          )}
          <h2 className="section-title">
            IT & Professional <span className="highlight">Courses</span>
          </h2>
          <p className="section-lede mt-4">
            Practical, hands-on training designed for the modern digital workplace.
          </p>
        </motion.div>

        {onSale.length > 0 && (
          <div className="mb-8 flex flex-wrap items-center justify-center gap-2">
            <span className="text-sm font-bold text-ink/70">Online admission open:</span>
            {onSale.map((c) => (
              <a key={c.slug} href={courseHref(c.slug)} className="font-bangla rounded-full bg-white px-4 py-1.5 text-sm font-semibold text-shonar ring-1 ring-shonar/30 hover:bg-shonar hover:text-white">
                {c.titleBn}
              </a>
            ))}
          </div>
        )}

        <div className="mb-10 flex justify-center">
          <div role="tablist" aria-label="Course level" className="inline-flex rounded-full bg-white p-1.5 ring-1 ring-ink/8">
            {tabs.map((tab, index) => (
              <button
                key={tab.id}
                id={`it-tab-${tab.id}`}
                role="tab"
                aria-controls="it-tabpanel"
                tabIndex={active === tab.id ? 0 : -1}
                onKeyDown={(e) => onTabKeyDown(e, index)}
                aria-selected={active === tab.id}
                onClick={() => choose(tab.id)}
                className={`relative rounded-full px-5 py-2.5 text-sm font-bold transition-colors sm:px-7 ${
                  active === tab.id ? 'text-white' : 'text-ink/70 hover:text-shonar'
                }`}
              >
                {active === tab.id && (
                  <motion.span
                    layoutId="it-tab"
                    className="absolute inset-0 rounded-full bg-shonar"
                    transition={{ type: 'spring', stiffness: 400, damping: 32 }}
                  />
                )}
                <span className="relative">{tab.label}</span>
              </button>
            ))}
          </div>
        </div>

        <AnimatePresence mode="wait">
          <motion.div
            key={active}
            id="it-tabpanel"
            role="tabpanel"
            aria-labelledby={`it-tab-${active}`}
            tabIndex={0}
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.3 }}
            className="grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-4"
          >
            {current.courses.map((course) => {
              const sale = saleOf(course);
              return (
              <div
                key={course.title}
                className="surface-card group flex flex-col p-6 transition-all duration-300 hover:-translate-y-1.5 hover:border-shonar/40"
              >
                <div className="icon-tile group-hover:bg-shonar group-hover:text-white">
                  <course.icon size={24} />
                </div>
                <h3 className="mt-5 text-xl font-semibold leading-snug text-ink">{course.title}</h3>
                <p className="mt-2 flex-1 text-sm leading-relaxed text-ink/70">{course.description}</p>

                <div className="mt-5 flex flex-wrap gap-2">
                  <span className="pill bg-mint text-shonar">
                    <Clock size={12} />
                    {course.duration}
                  </span>
                  {course.mode && (
                    <span className="pill bg-cream text-ink/70 ring-1 ring-ink/10">
                      <MapPin size={12} />
                      {course.mode}
                    </span>
                  )}
                </div>
                {course.schedule && (
                  <p className="mt-3 flex items-center gap-1.5 text-xs font-semibold text-ink/70">
                    <CalendarDays size={14} className="text-shonar" />
                    {course.schedule}
                  </p>
                )}

                <div className="mt-6 flex items-center justify-between border-t border-ink/10 pt-4">
                  {sale ? (
                    <a href={courseHref(sale.slug)} className="inline-flex items-center gap-1.5 text-sm font-bold text-shonar transition-all group-hover:gap-2.5">
                      Enroll online · <span className="font-bangla">{tk(sale.price)}</span>
                      <ArrowRight size={16} />
                    </a>
                  ) : (
                    <a href={enquiryHref(course.enquiry)} className="inline-flex items-center gap-1.5 text-sm font-bold text-shonar transition-all group-hover:gap-2.5">
                      Enroll now
                      <ArrowRight size={16} />
                    </a>
                  )}
                  {course.learnMoreHref && (
                    <a
                      href={course.learnMoreHref}
                      className="inline-flex items-center gap-1 text-xs font-semibold text-ink/70 underline-offset-4 hover:text-ink hover:underline"
                    >
                      <FileText size={14} />
                      Syllabus
                    </a>
                  )}
                </div>
              </div>
              );
            })}
          </motion.div>
        </AnimatePresence>
      </div>
    </section>
  );
}
