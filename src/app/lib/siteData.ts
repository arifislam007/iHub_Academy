import { useEffect, useState } from 'react';
import { apiBase } from './freeCourse';
import { navigate } from './router';
import type { SaleCourse } from '../components/OnlineCourses';
import type { Quote } from '../components/Pricing';

// Live data the home page shares: running offers and the courses on sale.
// Loaded once per visit and shared by every section that needs it.

export type Offer = {
  slug: string;
  title: string;
  badge: string;
  headline: string;
  subheadline: string;
  bannerUrl: string | null;
  endsAt: string | null;
  course: {
    mode: 'free' | 'paid';
    slug?: string;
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

export type SiteData = {
  loaded: boolean;
  offers: Offer[];
  courses: SaleCourse[];
  onlinePayment: boolean;
};

const EMPTY: SiteData = { loaded: false, offers: [], courses: [], onlinePayment: false };

let cache: Promise<SiteData> | null = null;

async function fetchJson<T>(path: string): Promise<T | null> {
  try {
    const r = await fetch(`${apiBase}${path}`, { signal: AbortSignal.timeout(15000) });
    return r.ok ? ((await r.json()) as T) : null;
  } catch {
    return null;
  }
}

function load(): Promise<SiteData> {
  cache ??= Promise.all([
    fetchJson<{ offers: Offer[] }>('/api/campaigns'),
    fetchJson<{ courses: SaleCourse[]; onlinePayment: boolean }>('/api/courses'),
  ]).then(([o, c]) => {
    // A failed load is retried on the next page that asks
    if (!o && !c) cache = null;
    return { loaded: true, offers: o?.offers ?? [], courses: c?.courses ?? [], onlinePayment: Boolean(c?.onlinePayment) };
  });
  return cache;
}

export function useSiteData(): SiteData {
  const [data, setData] = useState<SiteData>(EMPTY);
  useEffect(() => {
    let alive = true;
    load().then((d) => alive && setData(d));
    return () => {
      alive = false;
    };
  }, []);
  return data;
}

/** Page of an offer: the free course has its own address. */
export const offerHref = (o: Offer) => (o.course.mode === 'free' ? '/free-computer' : `/c/${encodeURIComponent(o.slug)}`);

/** Public page of a course on sale. */
export const courseHref = (slug: string) => `/course/${encodeURIComponent(slug)}`;

// "Enroll now" on a course with no online admission opens the enquiry form with that course picked.
export const enquiryHref = (course: string) => `/contact?course=${encodeURIComponent(course)}`;

export function openEnquiry(course: string) {
  navigate(enquiryHref(course));
  window.scrollTo({ top: 0 });
}

// Address of the hub, for the map link (the pillar number is left out until confirmed)
export const MAP_URL = 'https://www.google.com/maps/search/?api=1&query=' + encodeURIComponent('Ayesha Tower, 756 West Shewrapara, Mirpur, Dhaka');

// WhatsApp number for the floating chat button, in international form (e.g. 8801XXXXXXXXX).
// Left empty until the centre confirms which number answers WhatsApp; the button then calls the helpline.
export const WHATSAPP_NUMBER = '';
