// Money receipts: one for every payment that was actually received (paid, more than ৳0).
// Built on the fly from lms_orders and fc_payments, so there is nothing new to store.
//   key "o12" = lms_orders.id 12     key "f7" = fc_payments.id 7
// Students see their own receipts in the learning portal; payment staff can view and email any receipt.

import rateLimit from 'express-rate-limit';
import { HttpError } from './authUtil.js';
import { regNo, siteUrl } from './freeCourse.js';
import { siteSettings } from './admin.js';
import { cleanEmail, maskEmail, receiptMail, sendMail } from './mailer.js';

const FREE_COURSE = { en: '7-day free computer course', bn: '৭ দিনের ফ্রি কম্পিউটার কোর্স' };
const money = (v) => Math.round(Number(v) * 100) / 100;

export const receiptKeyFor = (kind, id) => `${kind === 'order' ? 'o' : 'f'}${id}`;

function parseKey(key) {
  const m = /^([of])(\d{1,9})$/.exec(String(key ?? ''));
  return m ? { kind: m[1] === 'o' ? 'order' : 'free', id: Number(m[2]) } : null;
}

// ---------- amount in words (Bangladesh style: thousand, lakh, crore) ----------

const ONES = ['', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'];
const TENS = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

function below1000(n) {
  const parts = [];
  if (n >= 100) {
    parts.push(`${ONES[Math.floor(n / 100)]} Hundred`);
    n %= 100;
  }
  if (n >= 20) {
    parts.push(TENS[Math.floor(n / 10)] + (n % 10 ? `-${ONES[n % 10]}` : ''));
  } else if (n > 0) {
    parts.push(ONES[n]);
  }
  return parts.join(' ');
}

function wholeInWords(n) {
  if (n === 0) return 'Zero';
  const parts = [];
  const crore = Math.floor(n / 1e7);
  if (crore) parts.push(`${wholeInWords(crore)} Crore`);
  n %= 1e7;
  const lakh = Math.floor(n / 1e5);
  if (lakh) parts.push(`${below1000(lakh)} Lakh`);
  n %= 1e5;
  const thousand = Math.floor(n / 1000);
  if (thousand) parts.push(`${below1000(thousand)} Thousand`);
  n %= 1000;
  if (n) parts.push(below1000(n));
  return parts.join(' ');
}

export function takaInWords(amount) {
  const total = Math.round(Number(amount) * 100);
  const taka = Math.floor(total / 100);
  const paisa = total % 100;
  return `${wholeInWords(taka)} Taka${paisa ? ` and ${wholeInWords(paisa)} Paisa` : ''} Only`;
}

// ---------- building a receipt ----------

const METHOD = { cash: 'Cash at the centre', online: 'Online payment', free: 'Free' };

/** One receipt, or null when there is no received payment behind the key. */
export async function loadReceipt(pool, key) {
  const k = parseKey(key);
  if (!k) return null;

  let r;
  if (k.kind === 'order') {
    const { rows } = await pool.query(
      `SELECT o.id, o.order_id, o.name, o.phone, o.email, o.batch, o.amount, o.list_price, o.discount, o.coupon_code,
              o.channel, o.method, o.bank_trx_id, o.recorded_by, o.created_at, o.verified_at, c.title, c.title_bn
         FROM lms_orders o JOIN lms_courses c ON c.id = o.course_id
        WHERE o.id = $1 AND o.status = 'paid' AND o.amount > 0`,
      [k.id]
    );
    const o = rows[0];
    if (!o) return null;
    const listPrice = o.list_price === null ? null : money(o.list_price);
    const discount = money(o.discount ?? 0);
    r = {
      ref: o.order_id,
      date: o.verified_at || o.created_at,
      name: o.name,
      phone: o.phone,
      email: o.email,
      course: o.title,
      courseBn: o.title_bn || o.title,
      batch: o.batch,
      regNo: null,
      items: [{ label: 'Course fee', labelBn: 'কোর্স ফি', amount: discount > 0 && listPrice ? listPrice : money(o.amount) }],
      discount,
      coupon: o.coupon_code,
      channel: o.channel,
      method: o.method,
      trxId: o.bank_trx_id,
      receivedBy: o.channel === 'cash' ? o.recorded_by : null,
      total: money(o.amount),
    };
  } else {
    const { rows } = await pool.query(
      `SELECT p.id, p.order_id, p.amount, p.channel, p.method, p.bank_trx_id, p.covers_admission, p.covers_certificate, p.created_at, p.verified_at,
              r.id AS reg_id, r.name, r.phone, r.email, r.batch
         FROM fc_payments p JOIN fc_registrations r ON r.id = p.registration_id
        WHERE p.id = $1 AND p.status = 'paid' AND p.amount > 0`,
      [k.id]
    );
    const p = rows[0];
    if (!p) return null;
    const items = [];
    const total = money(p.amount);
    if (p.covers_admission && p.covers_certificate) {
      items.push({ label: 'Admission + certificate fee', labelBn: 'ভর্তি ফি + সার্টিফিকেট ফি', amount: total });
    } else if (p.covers_certificate) {
      items.push({ label: 'Certificate fee', labelBn: 'সার্টিফিকেট ফি', amount: total });
    } else {
      items.push({ label: 'Admission fee', labelBn: 'ভর্তি ফি', amount: total });
    }
    r = {
      ref: p.order_id,
      date: p.verified_at || p.created_at,
      name: p.name,
      phone: p.phone,
      email: p.email,
      course: FREE_COURSE.en,
      courseBn: FREE_COURSE.bn,
      batch: p.batch,
      regNo: regNo(p.reg_id),
      items,
      discount: 0,
      coupon: null,
      channel: p.channel,
      method: p.method,
      trxId: p.bank_trx_id,
      receivedBy: null, // free-course payments do not record who took the cash
      total,
    };
  }

  const site = await siteSettings(pool);
  return {
    key: receiptKeyFor(k.kind, k.id),
    receiptNo: `MR-${r.ref}`,
    ...r,
    paidBy: r.channel === 'cash' ? METHOD.cash : [METHOD.online, r.method].filter(Boolean).join(' · '),
    inWords: takaInWords(r.total),
    org: {
      name: 'Sombhabona iHub',
      nameBn: 'সম্ভাবনা ইনোভেশন হাব',
      address: site.address,
      addressBn: site.addressBn,
      phone: site.helpline,
      email: site.email,
    },
  };
}

/** Receipts for one free-course registration (for the staff sign-ups list). */
async function receiptsForRegistration(pool, registrationId) {
  const { rows } = await pool.query(
    `SELECT id FROM fc_payments WHERE registration_id = $1 AND status = 'paid' AND amount > 0 ORDER BY COALESCE(verified_at, created_at)`,
    [registrationId]
  );
  return (await Promise.all(rows.map((row) => loadReceipt(pool, receiptKeyFor('free', row.id))))).filter(Boolean);
}

/** Where the receipt goes by default: the student's login email, else the email given when paying. */
async function registeredEmail(pool, receipt) {
  const { rows } = await pool.query(`SELECT email FROM lms_students WHERE phone = $1 AND email IS NOT NULL LIMIT 1`, [receipt.phone]);
  return cleanEmail(rows[0]?.email) || cleanEmail(receipt.email) || null;
}

export function registerReceiptRoutes(app, { pool, requirePayments, requireStudent }) {
  const limiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 300, standardHeaders: 'draft-7', legacyHeaders: false, message: { error: 'Too many requests. Please try again later.' } });
  const mailLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 40, standardHeaders: 'draft-7', legacyHeaders: false, message: { error: 'Too many emails. Please wait a few minutes.' } });

  const wrap = (fn) => async (req, res) => {
    try {
      await fn(req, res);
    } catch (error) {
      if (error instanceof HttpError) return res.status(error.status).json({ error: error.message });
      console.error(`Receipts ${req.method} ${req.path} failed:`, error);
      res.status(500).json({ error: 'Server error. Please try again.' });
    }
  };

  // ----- student: only their own (matched by the phone number on the payment) -----
  app.get('/api/lms/me/receipts/:key', limiter, requireStudent, wrap(async (req, res) => {
    const receipt = await loadReceipt(pool, req.params.key);
    if (!receipt || receipt.phone !== req.student.phone) throw new HttpError(404, 'রসিদটি পাওয়া যায়নি।');
    res.json({ receipt });
  }));

  // ----- payment staff (admin, accounts) -----
  app.get('/api/lms/admin/receipts', limiter, requirePayments, wrap(async (req, res) => {
    const id = Number(req.query.registrationId);
    if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, 'Choose a registration.');
    const receipts = await receiptsForRegistration(pool, id);
    res.json({ receipts, registeredEmail: receipts[0] ? await registeredEmail(pool, receipts[0]) : null });
  }));

  app.get('/api/lms/admin/receipts/:key', limiter, requirePayments, wrap(async (req, res) => {
    const receipt = await loadReceipt(pool, req.params.key);
    if (!receipt) throw new HttpError(404, 'No received payment for this receipt.');
    res.json({ receipt, registeredEmail: await registeredEmail(pool, receipt) });
  }));

  app.post('/api/lms/admin/receipts/:key/email', mailLimiter, requirePayments, wrap(async (req, res) => {
    const receipt = await loadReceipt(pool, req.params.key);
    if (!receipt) throw new HttpError(404, 'No received payment for this receipt.');
    const typed = String(req.body?.to ?? '').trim();
    const to = typed ? cleanEmail(typed) : await registeredEmail(pool, receipt);
    if (typed && !to) throw new HttpError(400, 'Enter a valid email address.');
    if (!to) throw new HttpError(400, 'This student has no email on file. Type an address to send it to.');
    // the logo only when the site has a public address the student's mail app can reach
    const site = siteUrl(req);
    const logoUrl = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(site) ? null : `${site}/brand/logo.png`;
    const ok = await sendMail(pool, { to, kind: 'receipt', ...receiptMail(receipt, { logoUrl }) });
    if (!ok) throw new HttpError(502, 'The email could not be sent. Check Email settings, or the email log for the reason.');
    res.json({ sent: true, to: maskEmail(to) });
  }));
}
