import { Menu, X, GraduationCap, Phone, ChevronDown, Flame } from 'lucide-react';
import { useState, useEffect, useRef } from 'react';
import { courseHref, useSiteData } from '../lib/siteData';
import { useLocationKey } from '../lib/router';
import { useSiteSettings } from '../lib/siteSettings';

// The course sections of the home page, grouped under "Courses"
const courseLinks = [
  { href: '/courses', label: 'IT & Professional Courses', hint: 'Design, marketing, office & IT support' },
  { href: '/courses?level=advanced', label: 'Advanced & Certification', hint: 'Linux, RHCSA, DevOps, AWS' },
  { href: '/spoken-english', label: 'Spoken English', hint: 'Beginner to advanced levels' },
  { href: '/nsda', label: 'NSDA Program', hint: 'Govt. certified Level 3' },
];

const links = [
  { href: '/offers', label: 'Offers' },
  { href: '/free-computer', label: 'Free Course' },
  { href: '/about', label: 'Why Us' },
  { href: '/contact', label: 'Contact' },
];

const COURSE_PATHS = ['/courses', '/spoken-english', '/nsda'];

export function Navigation() {
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [coursesOpen, setCoursesOpen] = useState(false);
  const [isScrolled, setIsScrolled] = useState(false);
  const { offers, courses } = useSiteData();
  const dropdown = useRef<HTMLDivElement>(null);
  const liveOffers = offers.length;
  const HELPLINE = useSiteSettings().helpline;
  useLocationKey();
  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  const isActive = (href: string) => href.split('?')[0] === path;
  const coursesActive = COURSE_PATHS.includes(path) || path.startsWith('/course/');
  const linkClass = (active: boolean) =>
    `inline-flex items-center whitespace-nowrap rounded-full px-3 py-2 text-sm font-semibold transition-colors ${active ? 'bg-mint text-shonar' : 'text-ink/70 hover:bg-mint hover:text-shonar'}`;

  useEffect(() => {
    const handleScroll = () => {
      setIsScrolled(window.scrollY > 20);
    };
    handleScroll();
    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  // Close the mobile menu on Escape, or when the viewport grows to desktop width (lg)
  useEffect(() => {
    if (!isMenuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setIsMenuOpen(false);
    };
    const desktop = window.matchMedia('(min-width: 1024px)');
    const onResize = () => {
      if (desktop.matches) setIsMenuOpen(false);
    };
    window.addEventListener('keydown', onKey);
    desktop.addEventListener('change', onResize);
    return () => {
      window.removeEventListener('keydown', onKey);
      desktop.removeEventListener('change', onResize);
    };
  }, [isMenuOpen]);

  // Courses dropdown: closes on Escape or a click elsewhere
  useEffect(() => {
    if (!coursesOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setCoursesOpen(false);
    };
    const onDown = (e: PointerEvent) => {
      if (!dropdown.current?.contains(e.target as Node)) setCoursesOpen(false);
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onDown);
    };
  }, [coursesOpen]);

  // One main action: running offers when there are any, otherwise the admission enquiry
  const cta = liveOffers > 0 ? { href: '/offers', label: 'See offers' } : { href: '/contact', label: 'Admission Open' };

  const offerBadge = liveOffers > 0 && (
    <span className="ml-1 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-sunrise px-1.5 text-[0.7rem] font-bold text-ink">{liveOffers}</span>
  );

  return (
    <nav className={`fixed inset-x-0 top-0 z-50 transition-all duration-300 ${
      isScrolled || isMenuOpen ? 'border-b border-ink/10 bg-cream/90 shadow-[0_10px_30px_-18px_rgba(14,42,34,0.4)] backdrop-blur-xl' : 'bg-transparent'
    }`}>
      <div className="section-shell">
        <div className="flex h-20 items-center justify-between gap-4">
          <a href="/" aria-label="Sombhabona iHub home" className="flex shrink-0 items-center gap-3" onClick={() => setIsMenuOpen(false)}>
            <div className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-shonar text-white">
              <GraduationCap size={22} />
              <span className="absolute -right-1 -top-1 h-3.5 w-3.5 rounded-full border-2 border-cream bg-sunrise" />
            </div>
            <div className="whitespace-nowrap leading-tight">
              <span className="block font-[family-name:var(--font-display)] text-lg font-semibold text-ink">
                Sombhabona <span className="text-shonar">iHub</span>
              </span>
              <span className="block text-[0.68rem] font-semibold uppercase tracking-[0.2em] text-ink/70">
                Future-ready skills
              </span>
            </div>
          </a>

          <div className="hidden items-center gap-1 lg:flex">
            <div ref={dropdown} className="relative">
              <button
                type="button"
                aria-expanded={coursesOpen}
                aria-controls="courses-menu"
                onClick={() => setCoursesOpen((o) => !o)}
                className={`${linkClass(coursesActive)} gap-1`}
              >
                Courses
                <ChevronDown size={16} className={`transition-transform ${coursesOpen ? 'rotate-180' : ''}`} />
              </button>
              {coursesOpen && (
                <div id="courses-menu" className="absolute left-0 top-full mt-2 w-72 rounded-2xl bg-white p-2 shadow-[0_24px_60px_-30px_rgba(14,42,34,0.55)] ring-1 ring-ink/10">
                  {courseLinks.map((link) => (
                    <a
                      key={link.href}
                      href={link.href}
                      onClick={() => setCoursesOpen(false)}
                      className="block rounded-xl px-3 py-2.5 hover:bg-mint"
                    >
                      <span className="block text-sm font-semibold text-ink">{link.label}</span>
                      <span className="block text-xs text-ink/55">{link.hint}</span>
                    </a>
                  ))}
                  {courses.length > 0 && (
                    <>
                      <p className="mt-2 border-t border-ink/10 px-3 pt-3 pb-1 text-[0.68rem] font-bold uppercase tracking-[0.16em] text-ink/50">Enroll online</p>
                      {courses.slice(0, 5).map((c) => (
                        <a
                          key={c.slug}
                          href={courseHref(c.slug)}
                          onClick={() => setCoursesOpen(false)}
                          className="font-bangla block rounded-xl px-3 py-2 text-sm font-semibold text-shonar hover:bg-mint"
                        >
                          {c.titleBn}
                        </a>
                      ))}
                    </>
                  )}
                </div>
              )}
            </div>
            {links.map((link) => (
              <a
                key={link.href}
                href={link.href}
                aria-current={isActive(link.href) ? 'page' : undefined}
                className={linkClass(isActive(link.href))}
              >
                {link.label}
                {link.href === '/offers' && offerBadge}
              </a>
            ))}
          </div>

          <div className="hidden items-center gap-3 lg:flex">
            <a href={`tel:${HELPLINE}`} className="hidden items-center gap-2 whitespace-nowrap text-sm font-semibold text-ink/70 hover:text-shonar xl:flex">
              <Phone size={16} />
              {HELPLINE}
            </a>
            <a href={cta.href} className="brand-button-primary whitespace-nowrap px-5 py-2.5 text-sm">
              {liveOffers > 0 && <Flame size={16} />}
              {cta.label}
            </a>
          </div>

          <button
            className="rounded-xl border border-ink/15 bg-white p-2 text-ink transition-colors hover:bg-mint lg:hidden"
            onClick={() => setIsMenuOpen(!isMenuOpen)}
            aria-label="Toggle navigation menu"
            aria-expanded={isMenuOpen}
            aria-controls="mobile-menu"
          >
            {isMenuOpen ? <X size={24} /> : <Menu size={24} />}
          </button>
        </div>

        {isMenuOpen && (
          <div id="mobile-menu" className="max-h-[calc(100dvh-5rem)] space-y-1 overflow-y-auto pb-5 lg:hidden">
            <p className="px-4 pt-1 pb-1 text-[0.68rem] font-bold uppercase tracking-[0.16em] text-ink/50">Courses</p>
            {courseLinks.map((link) => (
              <a
                key={link.href}
                href={link.href}
                onClick={() => setIsMenuOpen(false)}
                className="block rounded-xl px-4 py-2.5 text-sm font-semibold text-ink/80 hover:bg-mint hover:text-shonar"
              >
                {link.label}
              </a>
            ))}
            <div className="my-2 border-t border-ink/10" />
            {links.map((link) => (
              <a
                key={link.href}
                href={link.href}
                onClick={() => setIsMenuOpen(false)}
                aria-current={isActive(link.href) ? 'page' : undefined}
                className={`flex items-center rounded-xl px-4 py-2.5 text-sm font-semibold hover:bg-mint hover:text-shonar ${isActive(link.href) ? 'bg-mint text-shonar' : 'text-ink/80'}`}
              >
                {link.label}
                {link.href === '/offers' && offerBadge}
              </a>
            ))}
            <div className="grid grid-cols-2 gap-2 pt-2">
              <a href={`tel:${HELPLINE}`} className="brand-button-secondary py-2.5 text-sm">
                <Phone size={16} />
                Call us
              </a>
              <a href={cta.href} onClick={() => setIsMenuOpen(false)} className="brand-button-primary py-2.5 text-sm">
                {cta.label}
              </a>
            </div>
          </div>
        )}
      </div>
    </nav>
  );
}
