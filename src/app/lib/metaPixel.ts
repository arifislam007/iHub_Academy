// Meta (Facebook) Pixel. Loaded from this bundle instead of an inline <script>
// so the Content-Security-Policy can keep blocking inline scripts.

const PIXEL_ID = '1132669906241316';

type Fbq = ((...args: unknown[]) => void) & {
  callMethod?: (...args: unknown[]) => void;
  queue: unknown[];
  push: Fbq;
  loaded: boolean;
  version: string;
};

declare global {
  interface Window {
    fbq?: Fbq;
    _fbq?: Fbq;
  }
}

export function initMetaPixel() {
  if (typeof window === 'undefined' || window.fbq) return;

  // Same stub as Meta's snippet: queue calls until fbevents.js has loaded
  const n = function (...args: unknown[]) {
    if (n.callMethod) n.callMethod(...args);
    else n.queue.push(args);
  } as Fbq;
  n.push = n;
  n.loaded = true;
  n.version = '2.0';
  n.queue = [];
  window.fbq = n;
  if (!window._fbq) window._fbq = n;

  const script = document.createElement('script');
  script.async = true;
  script.src = 'https://connect.facebook.net/en_US/fbevents.js';
  document.head.appendChild(script);

  n('init', PIXEL_ID);
  n('track', 'PageView');
}

export function trackPixel(event: string, params?: Record<string, unknown>) {
  window.fbq?.('track', event, params);
}

/** Purchase fired once per registration, even if the return page is reloaded. */
export function trackPurchaseOnce(key: string, value: number) {
  const storageKey = `fc_pixel_purchase_${key}`;
  try {
    if (localStorage.getItem(storageKey)) return;
    localStorage.setItem(storageKey, '1');
  } catch {
    // storage blocked: still report the purchase
  }
  trackPixel('Purchase', { value, currency: 'BDT', content_name: 'Free Computer Course' });
}
