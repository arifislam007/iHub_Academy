// Shared helpers for the Free Computer Course landing page and certificate verification.

export const apiBase: string =
  (import.meta as { env?: { VITE_API_URL?: string } }).env?.VITE_API_URL || '';

export const FREE_COURSE_HASH = '#free-computer';
export const VERIFY_HASH = '#verify';

export const HELPLINE = '01835350647';

const BN_DIGITS = '০১২৩৪৫৬৭৮৯';

/** 2026 -> ২০২৬ */
export function toBn(value: number | string): string {
  return String(value).replace(/\d/g, (d) => BN_DIGITS[Number(d)]);
}

/** Route part of the hash: "#free-computer?payment=paid" -> "#free-computer" */
export function hashRoute(hash: string): string {
  return hash.split('?')[0] || '';
}

/** Query part of the hash: "#verify?no=SIH-26-AB" -> URLSearchParams */
export function hashParams(hash: string): URLSearchParams {
  const i = hash.indexOf('?');
  return new URLSearchParams(i === -1 ? '' : hash.slice(i + 1));
}

export function verifyLink(certificateNo: string): string {
  return `${window.location.origin}/${VERIFY_HASH}?no=${encodeURIComponent(certificateNo)}`;
}

/** Turn a fetch failure into a Bangla message for students. */
export function networkErrorMessage(err: unknown): string {
  if (err instanceof DOMException && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
    return `সার্ভার সাড়া দিতে দেরি করছে। আবার চেষ্টা করুন অথবা ${HELPLINE} নম্বরে কল করুন।`;
  }
  if (err instanceof TypeError) {
    return 'ইন্টারনেট সংযোগ পরীক্ষা করে আবার চেষ্টা করুন।';
  }
  return err instanceof Error ? err.message : 'কিছু একটা সমস্যা হয়েছে। আবার চেষ্টা করুন।';
}
