import { useEffect, useState } from 'react';
import { BadgeCheck, CircleAlert, GraduationCap, Loader2, Printer, Search, XCircle } from 'lucide-react';
import { apiBase, FREE_COURSE_HASH, hashParams, networkErrorMessage } from '../lib/freeCourse';

type Certificate = {
  valid: true;
  certificateNo: string;
  name: string;
  course: string;
  courseFrom: string | null;
  completedOn: string;
  batchNo: string | null;
  issuedAt: string;
  regNo: string;
};

type Result =
  | { kind: 'valid'; cert: Certificate }
  | { kind: 'invalid'; revoked: boolean; no: string }
  | { kind: 'error'; message: string };

// Dates are shown in Bangladesh time, whatever the viewer's timezone
function formatDate(value: string) {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00+06:00`) : new Date(value);
  return date.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Dhaka' });
}

export function CertificateVerify() {
  const [number, setNumber] = useState(() => hashParams(window.location.hash).get('no') ?? '');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<Result | null>(null);

  const lookup = async (raw: string) => {
    const no = raw.trim().toUpperCase();
    if (!no) return;
    setLoading(true);
    setResult(null);
    try {
      const res = await fetch(`${apiBase}/api/certificates/${encodeURIComponent(no)}`, {
        signal: AbortSignal.timeout(15000),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.valid) {
        setResult({ kind: 'valid', cert: data as Certificate });
        // Make the address shareable: /#verify?no=...
        window.history.replaceState(null, '', `${window.location.pathname}#verify?no=${encodeURIComponent(no)}`);
      } else if (res.status === 404 || data.valid === false) {
        setResult({ kind: 'invalid', revoked: Boolean(data.revoked), no });
      } else {
        throw new Error(data.error || 'যাচাই করা যায়নি। আবার চেষ্টা করুন।');
      }
    } catch (err) {
      setResult({ kind: 'error', message: networkErrorMessage(err) });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    document.title = 'সার্টিফিকেট যাচাই | Sombhabona iHub';
    if (number) lookup(number);
    // Run once for a shared link
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div className="font-bangla min-h-screen bg-cream text-ink">
      <header className="border-b border-ink/10 bg-cream print:hidden">
        <div className="section-shell flex h-16 items-center justify-between">
          <a href="#home" className="flex items-center gap-2 font-bold text-shonar">
            <GraduationCap size={26} aria-hidden /> Sombhabona iHub
          </a>
          <a href={FREE_COURSE_HASH} className="text-sm font-semibold text-shonar hover:underline">ফ্রি কম্পিউটার প্রশিক্ষণ</a>
        </div>
      </header>

      <main className="section-shell py-10 md:py-14">
        <div className="mx-auto max-w-2xl text-center print:hidden">
          <BadgeCheck size={44} className="mx-auto text-shonar" aria-hidden />
          <h1 className="mt-3 text-3xl font-bold md:text-4xl">সার্টিফিকেট যাচাই করুন</h1>
          <p className="mt-3 text-lg text-ink/70">
            সার্টিফিকেটে থাকা নম্বরটি লিখুন (যেমন SIH-26-XXXXXXXX)। Enter the certificate number to verify it.
          </p>
          <form
            className="mt-6 flex flex-col gap-3 sm:flex-row"
            onSubmit={(e) => {
              e.preventDefault();
              lookup(number);
            }}
          >
            <label htmlFor="cert-no" className="sr-only">Certificate number</label>
            <input
              id="cert-no"
              className="form-field text-center font-mono uppercase tracking-wider sm:flex-1 sm:text-left"
              placeholder="SIH-26-XXXXXXXX"
              maxLength={30}
              required
              autoCapitalize="characters"
              value={number}
              onChange={(e) => setNumber(e.target.value)}
            />
            <button type="submit" className="brand-button-green px-7" disabled={loading}>
              {loading ? <Loader2 size={18} className="animate-spin" aria-hidden /> : <Search size={18} aria-hidden />}
              যাচাই করুন
            </button>
          </form>
        </div>

        <div className="mt-10" aria-live="polite">
          {result?.kind === 'valid' && <CertificateView cert={result.cert} />}
          {result?.kind === 'invalid' && (
            <div className="mx-auto max-w-xl rounded-2xl border border-red-200 bg-red-50 p-6 text-center text-red-800">
              <XCircle size={40} className="mx-auto" aria-hidden />
              <p className="mt-2 text-xl font-bold">
                {result.revoked ? 'এই সার্টিফিকেটটি বাতিল করা হয়েছে' : 'এই নম্বরের কোনো সার্টিফিকেট পাওয়া যায়নি'}
              </p>
              <p className="mt-1 font-mono">{result.no}</p>
              <p className="mt-2 text-sm">
                {result.revoked ? 'This certificate has been revoked.' : 'No certificate matches this number. Check for typos.'}
              </p>
            </div>
          )}
          {result?.kind === 'error' && (
            <div role="alert" className="mx-auto flex max-w-xl gap-2 rounded-xl border border-amber-200 bg-amber-50 p-4 text-amber-900">
              <CircleAlert className="shrink-0" aria-hidden /> {result.message}
            </div>
          )}
        </div>
      </main>
    </div>
  );
}

function certificateUrl(no: string, print = false) {
  return `/certificate/certificate.html?no=${encodeURIComponent(no)}${print ? '&print=1' : ''}`;
}

function CertificateView({ cert }: { cert: Certificate }) {
  const rows: [string, string][] = [
    ['নাম / Name', cert.name],
    ['কোর্স / Course', cert.course],
    ['কোর্সের সময়কাল / Period', `${cert.courseFrom ? formatDate(cert.courseFrom) : '—'} – ${formatDate(cert.completedOn)}`],
    ['ব্যাচ / Batch', cert.batchNo || '—'],
    ['সার্টিফিকেট নম্বর / Certificate No.', cert.certificateNo],
    ['ইস্যুর তারিখ / Issued', formatDate(cert.issuedAt)],
  ];
  return (
    <div className="mx-auto max-w-2xl overflow-hidden rounded-3xl border-2 border-shonar bg-white shadow-xl">
      <div className="flex items-center gap-3 bg-shonar px-6 py-4 text-white">
        <BadgeCheck size={32} className="shrink-0 text-sunrise" aria-hidden />
        <div>
          <p className="text-xl font-bold">সার্টিফিকেটটি বৈধ</p>
          <p className="text-sm text-white/85">Verified — issued by Sombhabona Learning and Innovation Hub</p>
        </div>
      </div>
      <dl className="divide-y divide-ink/10 px-6">
        {rows.map(([label, value]) => (
          <div key={label} className="grid gap-1 py-3 sm:grid-cols-[14rem_1fr]">
            <dt className="text-sm text-ink/60">{label}</dt>
            <dd style={{ fontFamily: 'var(--font-body)' }} className="font-semibold">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="flex flex-wrap gap-3 border-t border-ink/10 bg-mint/50 px-6 py-4">
        <a href={certificateUrl(cert.certificateNo)} target="_blank" rel="noopener" className="brand-button-green">
          সার্টিফিকেট দেখুন
        </a>
        <a href={certificateUrl(cert.certificateNo, true)} target="_blank" rel="noopener" className="brand-button-secondary">
          <Printer size={18} aria-hidden /> ডাউনলোড / প্রিন্ট (PDF)
        </a>
      </div>
    </div>
  );
}

export default CertificateVerify;
