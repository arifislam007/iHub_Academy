// Payment history for students and the dues report for admins.
// Read-only: built from the existing orders, free-course registrations and their payments.

import rateLimit from 'express-rate-limit';
import { HttpError } from './authUtil.js';
import { FC_CONFIG, regNo } from './freeCourse.js';

const money = (v) => Math.round(Number(v) * 100) / 100;

/** Everything a student has paid or still owes, newest first. */
export async function studentPayments(pool, phone) {
  const [orders, fcPays, fcRegs] = await Promise.all([
    pool.query(
      `SELECT o.id, o.order_id, o.amount, o.channel, o.status, o.method, o.created_at, o.verified_at, o.batch, o.coupon_code, o.discount, o.list_price,
              c.title, c.title_bn
         FROM lms_orders o JOIN lms_courses c ON c.id = o.course_id
        WHERE o.phone = $1
          -- unfinished online attempts are noise after a day
          AND NOT (o.status = 'initiated' AND o.created_at < NOW() - INTERVAL '1 day')
        ORDER BY o.created_at DESC LIMIT 200`,
      [phone]
    ),
    pool.query(
      `SELECT p.id, p.order_id, p.amount, p.channel, p.status, p.method, p.covers_admission, p.covers_certificate, p.created_at, p.verified_at, r.id AS reg_id, r.batch
         FROM fc_payments p JOIN fc_registrations r ON r.id = p.registration_id
        WHERE r.phone = $1 AND NOT (p.status = 'initiated' AND p.created_at < NOW() - INTERVAL '1 day')
        ORDER BY p.created_at DESC LIMIT 100`,
      [phone]
    ),
    pool.query(
      `SELECT r.id, r.batch, r.admission_paid, r.certificate_paid, r.wants_certificate, r.created_at
         FROM fc_registrations r WHERE r.phone = $1 ORDER BY r.created_at DESC`,
      [phone]
    ),
  ]);

  const free = '৭ দিনের ফ্রি কম্পিউটার কোর্স';
  const history = [
    ...orders.rows
      .filter((o) => o.status !== 'cash_due')
      .map((o) => ({
        ref: o.order_id,
        course: o.title_bn || o.title,
        batch: o.batch,
        what: 'কোর্স ফি',
        amount: money(o.amount),
        listPrice: o.list_price === null ? null : money(o.list_price),
        discount: money(o.discount ?? 0),
        coupon: o.coupon_code,
        channel: o.channel, // online | cash | free
        method: o.method,
        status: o.status === 'initiated' ? 'pending' : o.status, // paid | pending | failed | cancelled
        date: o.verified_at || o.created_at,
        receiptKey: o.status === 'paid' && Number(o.amount) > 0 ? `o${o.id}` : null,
      })),
    ...fcPays.rows.map((p) => ({
      ref: p.order_id,
      course: free,
      batch: p.batch,
      what: [p.covers_admission && 'ভর্তি ফি', p.covers_certificate && 'সার্টিফিকেট ফি'].filter(Boolean).join(' + '),
      amount: money(p.amount),
      listPrice: null,
      discount: 0,
      coupon: null,
      channel: p.channel,
      method: p.method,
      status: p.status === 'initiated' ? 'pending' : p.status,
      date: p.verified_at || p.created_at,
      receiptKey: p.status === 'paid' && Number(p.amount) > 0 ? `f${p.id}` : null,
    })),
  ].sort((a, b) => new Date(b.date) - new Date(a.date));

  const dues = [
    ...orders.rows
      .filter((o) => o.status === 'cash_due')
      .map((o) => ({ ref: o.order_id, course: o.title_bn || o.title, batch: o.batch, what: 'কোর্স ফি (সেন্টারে পরিশোধ)', amount: money(o.amount), since: o.created_at })),
    ...fcRegs.rows.flatMap((r) => {
      const out = [];
      if (!r.admission_paid) out.push({ ref: regNo(r.id), course: free, batch: r.batch, what: 'ভর্তি ফি', amount: FC_CONFIG.admissionFee, since: r.created_at });
      else if (r.wants_certificate && !r.certificate_paid) out.push({ ref: regNo(r.id), course: free, batch: r.batch, what: 'সার্টিফিকেট ফি', amount: FC_CONFIG.certificateFee, since: r.created_at });
      return out;
    }),
  ];

  const paidTotal = history.filter((h) => h.status === 'paid').reduce((s, h) => s + h.amount, 0);
  const dueTotal = dues.reduce((s, d) => s + d.amount, 0);
  return { history, dues, paidTotal: money(paidTotal), dueTotal: money(dueTotal) };
}

export function registerPaymentRoutes(app, { pool, requireAdmin, requireStudent }) {
  const limiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 300, standardHeaders: 'draft-7', legacyHeaders: false, message: { error: 'Too many requests. Please try again later.' } });

  const wrap = (fn) => async (req, res) => {
    try {
      await fn(req, res);
    } catch (error) {
      if (error instanceof HttpError) return res.status(error.status).json({ error: error.message });
      console.error(`Payments ${req.method} ${req.path} failed:`, error);
      res.status(500).json({ error: 'Server error. Please try again.' });
    }
  };

  // ----- student -----
  app.get('/api/lms/me/payments', requireStudent, wrap(async (req, res) => {
    res.json(await studentPayments(pool, req.student.phone));
  }));

  // ----- admin: money still to collect -----
  app.get('/api/lms/admin/dues', limiter, requireAdmin, wrap(async (req, res) => {
    const [cashDue, failed, freeUnpaid] = await Promise.all([
      // "Register, pay at the centre"
      pool.query(
        `SELECT o.id, o.order_id, o.name, o.phone, o.email, o.batch, o.amount, o.created_at, c.title AS course_title
           FROM lms_orders o JOIN lms_courses c ON c.id = o.course_id
          WHERE o.status = 'cash_due' ORDER BY o.created_at`
      ),
      // Online payments that did not go through in the last 30 days, where the student has not paid or joined since
      pool.query(
        `SELECT o.id, o.order_id, o.name, o.phone, o.email, o.batch, o.amount, o.status, o.created_at, c.title AS course_title
           FROM lms_orders o JOIN lms_courses c ON c.id = o.course_id
          WHERE o.channel = 'online' AND o.created_at > NOW() - INTERVAL '30 days'
            AND (o.status IN ('failed', 'cancelled') OR (o.status = 'initiated' AND o.created_at < NOW() - INTERVAL '30 minutes'))
            AND NOT EXISTS (SELECT 1 FROM lms_orders p WHERE p.phone = o.phone AND p.course_id = o.course_id AND p.status IN ('paid', 'cash_due'))
            AND NOT EXISTS (SELECT 1 FROM lms_enrollments e JOIN lms_students st ON st.id = e.student_id
                             WHERE st.phone = o.phone AND e.course_id = o.course_id AND e.status <> 'withdrawn')
            AND o.id = (SELECT MAX(o2.id) FROM lms_orders o2 WHERE o2.phone = o.phone AND o2.course_id = o.course_id)
          ORDER BY o.created_at DESC`
      ),
      // Free course: admission (or wanted certificate) not paid, in batches that have not ended
      pool.query(
        `SELECT r.id, r.name, r.phone, r.email, r.batch, r.admission_paid, r.certificate_paid, r.wants_certificate, r.created_at,
                to_char(b.start_date, 'YYYY-MM-DD') AS start_date, b.is_current
           FROM fc_registrations r LEFT JOIN fc_batches b ON b.code = r.batch
          WHERE (NOT r.admission_paid OR (r.wants_certificate AND NOT r.certificate_paid))
            AND (b.is_current OR b.end_date IS NULL OR b.end_date >= (NOW() AT TIME ZONE 'Asia/Dhaka')::date - 30)
          ORDER BY r.created_at`
      ),
    ]);
    const sum = (rows, f) => money(rows.reduce((s, r) => s + f(r), 0));
    const free = freeUnpaid.rows.map((r) => {
      const what = !r.admission_paid ? 'admission' : 'certificate';
      return {
        registrationId: r.id,
        ref: regNo(r.id),
        name: r.name,
        phone: r.phone,
        email: r.email,
        batch: r.batch,
        isCurrent: r.is_current,
        what,
        amount: what === 'admission' ? FC_CONFIG.admissionFee + (r.wants_certificate && !r.certificate_paid ? FC_CONFIG.certificateFee : 0) : FC_CONFIG.certificateFee,
        createdAt: r.created_at,
      };
    });
    const order = (o) => ({ orderId: o.id, ref: o.order_id, name: o.name, phone: o.phone, email: o.email, course: o.course_title, batch: o.batch, amount: money(o.amount), status: o.status, createdAt: o.created_at });
    res.json({
      cashDue: cashDue.rows.map(order),
      failedOnline: failed.rows.map(order),
      freeUnpaid: free,
      totals: {
        cashDue: sum(cashDue.rows, (r) => Number(r.amount)),
        failedOnline: sum(failed.rows, (r) => Number(r.amount)),
        freeUnpaid: sum(free, (r) => r.amount),
      },
      fees: { admission: FC_CONFIG.admissionFee, certificate: FC_CONFIG.certificateFee },
    });
  }));
}
