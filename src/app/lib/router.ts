import { useEffect, useState } from 'react';
import { hashRoute } from './freeCourse';

// The public site is several pages with real addresses (/courses, /contact…).
// Moving between them uses the History API, so no full reload happens.
// Older hash links (#contact, #it-courses…) still work: they are sent to the matching page.

export type MainPage = 'home' | 'courses' | 'spoken-english' | 'nsda' | 'about' | 'contact';

export const PAGES: Record<MainPage, { path: string; title: string; label: string; description: string }> = {
  home: { path: '/', label: 'Home', title: 'Sombhabona iHub | English, IT & Freelancing Training', description: 'Practical IT, Spoken English and NSDA-certified training in Mirpur, Dhaka. Free computer course, running offers and online admission.' },
  courses: { path: '/courses', label: 'IT Courses', title: 'IT & Professional Courses | Sombhabona iHub', description: 'Graphic design, digital marketing, office, Linux, RHCSA, DevOps and AWS courses with hands-on classes in Mirpur, Dhaka.' },
  'spoken-english': { path: '/spoken-english', label: 'Spoken English', title: 'Spoken English Course | Sombhabona iHub', description: 'Beginner to advanced spoken English with small batches and weekend-friendly classes in Mirpur, Dhaka.' },
  nsda: { path: '/nsda', label: 'NSDA Program', title: 'NSDA ASSET Program | Sombhabona iHub', description: 'Government-certified NSDA Level 3 training in digital marketing, graphics design and IT support.' },
  about: { path: '/about', label: 'Why Us', title: 'Why Sombhabona iHub', description: 'Why students, job seekers and freelancers choose Sombhabona iHub for practical skills training.' },
  contact: { path: '/contact', label: 'Contact', title: 'Contact & Admission | Sombhabona iHub', description: 'Call, visit or send an admission enquiry to Sombhabona iHub, Shewrapara, Mirpur, Dhaka.' },
};

// Old one-page section links → their page now
const LEGACY_HASH: Record<string, string> = {
  '#home': '/',
  '#/': '/',
  '#faq': '/',
  '#it-courses': '/courses',
  '#advanced-courses': '/courses?level=advanced',
  '#courses': '/spoken-english',
  '#admission': '/nsda',
  '#why-us': '/about',
  '#contact': '/contact',
};

// Standalone pages, by clean address (their hash form keeps working too)
const PATH_ROUTES: [RegExp, (m: RegExpMatchArray) => string][] = [
  [/^\/offers\/?$/, () => '#offers'],
  [/^\/free-computer\/?$/, () => '#free-computer'],
  [/^\/verify\/?$/, () => '#verify'],
  [/^\/enroll\/?$/, () => '#enroll'],
  [/^\/c\/([^/]+)\/?$/, (m) => `#c/${m[1]}`],
  [/^\/course\/([^/]+)\/?$/, (m) => `#course/${m[1]}`],
];

/**
 * What to show for the current address: a standalone page's hash route ("#offers", "#c/x"…),
 * "page:<name>" for a page of the main site, or "page:not-found".
 */
export function currentRoute(): string {
  if (typeof window === 'undefined') return 'page:home';
  const hash = hashRoute(window.location.hash);
  if (hash && LEGACY_HASH[hash]) {
    window.history.replaceState(null, '', LEGACY_HASH[hash]);
    return currentRoute();
  }
  // A standalone page's hash wins; any other hash is an in-page anchor of the page at this path
  if (/^#(offers|free-computer|verify|enroll|admin)$|^#(c|course)\/./.test(hash)) return hash;
  const path = window.location.pathname;
  for (const [re, to] of PATH_ROUTES) {
    const m = path.match(re);
    if (m) return to(m);
  }
  const page = (Object.keys(PAGES) as MainPage[]).find((k) => PAGES[k].path === path.replace(/\/+$/, '') || (k === 'home' && (path === '/' || path === '/index.html')));
  return page ? `page:${page}` : 'page:not-found';
}

const CHANGE = 'site:navigate';

export function navigate(to: string, { replace = false } = {}) {
  window.history[replace ? 'replaceState' : 'pushState'](null, '', to);
  window.dispatchEvent(new Event(CHANGE));
}

/** Re-renders on every address change (links, back/forward, hash changes). */
export function useLocationKey(): string {
  const read = () => `${window.location.pathname}${window.location.search}${window.location.hash}`;
  const [key, setKey] = useState(read);
  useEffect(() => {
    const on = () => setKey(read());
    window.addEventListener(CHANGE, on);
    window.addEventListener('popstate', on);
    window.addEventListener('hashchange', on);
    return () => {
      window.removeEventListener(CHANGE, on);
      window.removeEventListener('popstate', on);
      window.removeEventListener('hashchange', on);
    };
  }, []);
  return key;
}

// Paths the site does not own: other apps, the API, files
const EXTERNAL = /^\/(learn|admin|api|uploads|certificate)(\/|$)|\.[a-z0-9]{2,5}$/i;

/** Same-site links ("/courses", "/c/x") move without a reload. */
export function installLinkHandler() {
  const onClick = (e: MouseEvent) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = (e.target as Element | null)?.closest?.('a');
    if (!a || (a.target && a.target !== '_self') || a.hasAttribute('download')) return;
    const href = a.getAttribute('href') || '';
    if (!href.startsWith('/') || href.startsWith('//')) return;
    const url = new URL(href, window.location.origin);
    if (EXTERNAL.test(url.pathname)) return;
    e.preventDefault();
    if (url.pathname + url.search + url.hash !== window.location.pathname + window.location.search + window.location.hash) {
      navigate(url.pathname + url.search + url.hash);
    }
    window.scrollTo({ top: 0 });
  };
  document.addEventListener('click', onClick);
  return () => document.removeEventListener('click', onClick);
}

/** Query value of the current address, e.g. ?course=linux on /contact. */
export const queryParam = (name: string) => new URLSearchParams(window.location.search).get(name);
