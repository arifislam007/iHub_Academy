import { useEffect } from 'react';
import { motion } from 'motion/react';
import { ArrowRight, BadgeCheck, ChevronRight, Flame, Laptop, MessageSquareText, Phone, Send, Terminal } from 'lucide-react';
import { Hero } from './Hero';
import { ITCourses } from './ITCourses';
import { SpokenEnglishCourse } from './SpokenEnglishCourse';
import { AssetProgram } from './AssetProgram';
import { WhyChoose } from './WhyChoose';
import { Contact } from './Contact';
import { OffersStrip } from './OffersStrip';
import { HomeExtras } from './HomeExtras';
import { HELPLINE } from '../lib/freeCourse';
import { useSiteData } from '../lib/siteData';
import { PAGES, type MainPage } from '../lib/router';

/** One page of the main site. The sections are the same ones the one-page site had. */
export function SitePage({ page }: { page: MainPage | 'not-found' }) {
  useEffect(() => {
    const meta = page === 'not-found' ? { title: 'Page not found | Sombhabona iHub', description: PAGES.home.description } : PAGES[page];
    document.title = meta.title;
    document.querySelector('meta[name="description"]')?.setAttribute('content', meta.description);
    document.querySelector('meta[property="og:title"]')?.setAttribute('content', meta.title);
    document.querySelector('meta[property="og:description"]')?.setAttribute('content', meta.description);
  }, [page]);

  return (
    <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.35, ease: 'easeOut' }}>
      {page === 'home' && (
        <>
          <Hero />
          <OffersStrip />
          <ProgramsOverview />
          <HomeExtras />
          <CtaBand />
        </>
      )}
      {page === 'courses' && (
        <>
          <PageTrail page="courses" tone="bg-mint" />
          <div className="[&>section]:pt-8 md:[&>section]:pt-12"><ITCourses /></div>
          <CtaBand />
        </>
      )}
      {page === 'spoken-english' && (
        <>
          <PageTrail page="spoken-english" tone="bg-cream" />
          <div className="[&>section]:pt-8 md:[&>section]:pt-12"><SpokenEnglishCourse /></div>
          <CtaBand />
        </>
      )}
      {page === 'nsda' && (
        <>
          <PageTrail page="nsda" tone="bg-shonar" dark />
          <div className="[&>section]:pt-8 md:[&>section]:pt-12"><AssetProgram /></div>
          <CtaBand />
        </>
      )}
      {page === 'about' && (
        <>
          <PageTrail page="about" tone="bg-cream" />
          <div className="[&>section]:pt-8 md:[&>section]:pt-12"><WhyChoose /></div>
          <ProgramsOverview title="Find your path" />
          <CtaBand />
        </>
      )}
      {page === 'contact' && (
        <>
          <PageTrail page="contact" tone="bg-mint" />
          <div className="[&>section]:pt-8 md:[&>section]:pt-12"><Contact /></div>
          <HomeExtras />
        </>
      )}
      {page === 'not-found' && <NotFound />}
    </motion.div>
  );
}

/** Breadcrumb above a page's section; the page's main heading for screen readers and search engines. */
function PageTrail({ page, tone, dark = false }: { page: MainPage; tone: string; dark?: boolean }) {
  return (
    <div className={`${tone} pt-6 md:pt-8`}>
      <div className="section-shell">
        <h1 className="sr-only">{PAGES[page].title.split(' | ')[0]}</h1>
        <nav aria-label="Breadcrumb">
          <ol className={`flex items-center gap-1.5 text-sm font-semibold ${dark ? 'text-white/70' : 'text-ink/55'}`}>
            <li><a href="/" className={dark ? 'hover:text-white' : 'hover:text-shonar'}>Home</a></li>
            <li aria-hidden="true"><ChevronRight size={14} /></li>
            <li aria-current="page" className={dark ? 'text-white' : 'text-ink'}>{PAGES[page].label}</li>
          </ol>
        </nav>
      </div>
    </div>
  );
}

const programs = [
  { href: '/courses', icon: Laptop, title: 'IT & Professional', text: 'Graphic design, digital marketing, AI office tools and computer basics with IT support.', tag: 'Foundation' },
  { href: '/courses?level=advanced', icon: Terminal, title: 'Advanced & Certification', text: 'Linux, RHCSA & RHCE exam prep, DevOps & Docker and AWS cloud through hands-on labs.', tag: 'Career track' },
  { href: '/spoken-english', icon: MessageSquareText, title: 'Spoken English', text: 'Four levels from beginner to full programme, with small batches and weekend-friendly classes.', tag: 'All levels' },
  { href: '/nsda', icon: BadgeCheck, title: 'NSDA ASSET Program', text: 'Government-certified Level 3 training in digital marketing, graphics design and IT support.', tag: 'Govt. certified' },
];

/** The four learning paths, each leading to its page. */
export function ProgramsOverview({ title = 'Choose your learning path' }: { title?: string }) {
  return (
    <section aria-labelledby="paths-title" className="section-pad bg-mint">
      <div className="section-shell">
        <div className="mb-10 max-w-2xl">
          <span className="section-eyebrow mb-5 bg-white">Programs</span>
          <h2 id="paths-title" className="section-title">{title}</h2>
          <p className="section-lede mt-4 mx-0">Every course is taught in class with practical work, so you leave able to do the job, not just describe it.</p>
        </div>
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          {programs.map((p, i) => (
            <motion.a
              key={p.href}
              href={p.href}
              initial={{ opacity: 0, y: 18 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              transition={{ duration: 0.45, delay: i * 0.07 }}
              className="surface-card group flex flex-col p-6 transition-all duration-300 hover:-translate-y-1.5 hover:border-shonar/40"
            >
              <div className="flex items-center justify-between">
                <div className="icon-tile group-hover:bg-shonar group-hover:text-white"><p.icon size={24} /></div>
                <span className="pill bg-cream text-ink/60 ring-1 ring-ink/10">{p.tag}</span>
              </div>
              <h3 className="mt-5 text-xl font-semibold text-ink">{p.title}</h3>
              <p className="mt-2 flex-1 text-sm leading-relaxed text-ink/70">{p.text}</p>
              <span className="mt-5 inline-flex items-center gap-1.5 text-sm font-bold text-shonar transition-all group-hover:gap-2.5">
                Explore <ArrowRight size={16} />
              </span>
            </motion.a>
          ))}
        </div>
      </div>
    </section>
  );
}

/** Closing call to action at the foot of each page. */
function CtaBand() {
  const { offers } = useSiteData();
  return (
    <section className="py-16 md:py-20">
      <div className="section-shell">
        <div className="relative overflow-hidden rounded-[2rem] bg-ink px-6 py-10 text-white md:px-12 md:py-14">
          <div className="pointer-events-none absolute -right-20 -top-24 h-72 w-72 rounded-full bg-shonar/40 blur-2xl" />
          <div className="pointer-events-none absolute -bottom-24 left-10 h-60 w-60 rounded-full bg-sunrise/15 blur-2xl" />
          <div className="relative grid items-center gap-8 lg:grid-cols-[1.3fr_1fr]">
            <div>
              <h2 className="font-[family-name:var(--font-display)] text-3xl font-semibold leading-tight md:text-4xl">
                Not sure which course fits you?
              </h2>
              <p className="mt-3 max-w-xl text-white/75">Tell us where you are now and what you want to do next. Our admission team will suggest a path and the next batch.</p>
            </div>
            <div className="flex flex-col gap-3 sm:flex-row lg:justify-end">
              <a href="/contact" className="brand-button-primary px-6"><Send size={17} /> Send an enquiry</a>
              {offers.length > 0 ? (
                <a href="/offers" className="inline-flex items-center justify-center gap-2 rounded-full bg-white/10 px-6 py-3 font-bold text-white ring-1 ring-white/25 hover:bg-white/15"><Flame size={17} /> See offers</a>
              ) : (
                <a href={`tel:${HELPLINE}`} className="inline-flex items-center justify-center gap-2 rounded-full bg-white/10 px-6 py-3 font-bold text-white ring-1 ring-white/25 hover:bg-white/15"><Phone size={17} /> {HELPLINE}</a>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

function NotFound() {
  return (
    <section className="section-pad">
      <div className="section-shell max-w-2xl text-center">
        <p className="font-[family-name:var(--font-display)] text-7xl font-semibold text-shonar/30">404</p>
        <h1 className="section-title mt-2">This page could not be found</h1>
        <p className="section-lede mt-4">The link may be old or mistyped. These pages are a good place to start:</p>
        <div className="mt-8 flex flex-wrap justify-center gap-3">
          <a href="/" className="brand-button-primary px-6">Home</a>
          <a href="/courses" className="brand-button-secondary px-6">IT Courses</a>
          <a href="/offers" className="brand-button-secondary px-6">Offers</a>
          <a href="/contact" className="brand-button-secondary px-6">Contact</a>
        </div>
      </div>
    </section>
  );
}
