import { useEffect, useState } from 'react';
import { apiBase } from './freeCourse';

// Contact details, address, social links and brochure, set by an admin under Settings › Site details.
// These defaults are what the site showed before, used until the settings arrive (or if they cannot load).
export type SiteSettings = {
  helpline: string;
  whatsapp: string;
  email: string;
  address: string;
  addressShort: string;
  addressBn: string;
  officeHours: string;
  mapUrl: string;
  facebook: string;
  instagram: string;
  youtube: string;
  linkedin: string;
  brochureUrl: string;
};

export const SITE_DEFAULTS: SiteSettings = {
  helpline: '01835350647',
  whatsapp: '',
  email: 'info@sombhabona.com',
  address: '756 West Sewrapara, Mirpur, Dhaka',
  addressShort: 'Near Metro Pillar 304, Mirpur, Dhaka',
  addressBn: '৭৫৬ আয়শা টাওয়ার (৪র্থ তলা), শেওড়াপাড়া, মিরপুর, ঢাকা',
  officeHours: 'Saturday to Thursday, 9 AM to 6 PM',
  mapUrl: 'https://www.google.com/maps/search/?api=1&query=Ayesha%20Tower%2C%20756%20West%20Shewrapara%2C%20Mirpur%2C%20Dhaka',
  facebook: '',
  instagram: '',
  youtube: '',
  linkedin: '',
  brochureUrl: '/sombhabona_courses.pdf',
};

let cache: Promise<SiteSettings> | null = null;

function load(): Promise<SiteSettings> {
  cache ??= fetch(`${apiBase}/api/site-settings`, { signal: AbortSignal.timeout(10000) })
    .then((r) => (r.ok ? r.json() : null))
    .then((d) => ({ ...SITE_DEFAULTS, ...(d?.settings ?? {}) }))
    .catch(() => {
      cache = null;
      return SITE_DEFAULTS;
    });
  return cache;
}

export function useSiteSettings(): SiteSettings {
  const [s, setS] = useState<SiteSettings>(SITE_DEFAULTS);
  useEffect(() => {
    let alive = true;
    load().then((v) => alive && setS(v));
    return () => {
      alive = false;
    };
  }, []);
  return s;
}
