// Free Computer Course campaign: registration, shurjoPay payments, seats, certificates.
import crypto from 'node:crypto';
import rateLimit from 'express-rate-limit';
import { createPayment, verifyPayment, isShurjoPayConfigured, SP_CODES } from './shurjopay.js';
import { currentBatch, batchByCode } from './batches.js';
import { cleanEmail, sendMail, freeRegistrationMail } from './mailer.js';

export const FC_CONFIG = {
  batch: process.env.FC_BATCH || '2026-12-17', // batch start (orientation) date, YYYY-MM-DD
  batchNo: process.env.FC_BATCH_NO || '01', // printed on the certificate
  seats: Number(process.env.FC_SEATS) || 24,
  admissionFee: 200,
  certificateFee: 100,
  courseName: '7 DAYS BASIC COMPUTER COURSE', // as printed on the certificate
  courseNameBn: '৭ দিনের বেসিক কম্পিউটার প্রশিক্ষণ',
};

const trimUrl = (u) => (u || '').trim().replace(/\/+$/, '');
const isLocalUrl = (u) => /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(u);
const CONFIGURED_SITE_URL = trimUrl(process.env.PUBLIC_SITE_URL);
const CONFIGURED_API_URL = trimUrl(process.env.PUBLIC_API_URL);

// The address the visitor actually used (nginx forwards Host; the outer TLS proxy sets X-Forwarded-Proto)
function requestOrigin(req) {
  const host = req.get('host') || '';
  return /^[a-z0-9.-]+(:\d+)?$/i.test(host) ? `${req.protocol}://${host}` : '';
}

/**
 * Public site URL: PUBLIC_SITE_URL, unless it is missing or still points at localhost
 * while the site is being used on a real domain (a common deploy slip). Then use that domain.
 */
export function siteUrl(req) {
  const origin = requestOrigin(req);
  if (CONFIGURED_SITE_URL && !(isLocalUrl(CONFIGURED_SITE_URL) && origin && !isLocalUrl(origin))) {
    return CONFIGURED_SITE_URL;
  }
  return origin || CONFIGURED_SITE_URL || 'http://localhost:5173';
}

// Where shurjoPay sends the student back. Same origin as the site in production (nginx proxies /api).
export function returnBaseUrl(req) {
  const origin = requestOrigin(req);
  return CONFIGURED_API_URL && !(isLocalUrl(CONFIGURED_API_URL) && origin && !isLocalUrl(origin))
    ? CONFIGURED_API_URL
    : siteUrl(req);
}

function returnUrl(req) {
  return `${returnBaseUrl(req)}/api/free-course/payment/return`;
}

const LIMITS = { name: 100, location: 120 };
const CERT_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I

export const FC_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS fc_registrations (
    id SERIAL PRIMARY KEY,
    name VARCHAR(100) NOT NULL,
    phone VARCHAR(11) NOT NULL,
    location VARCHAR(120) NOT NULL,
    batch VARCHAR(20) NOT NULL,
    wants_certificate BOOLEAN NOT NULL DEFAULT FALSE,
    admission_paid BOOLEAN NOT NULL DEFAULT FALSE,
    certificate_paid BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (batch, phone)
);

CREATE TABLE IF NOT EXISTS fc_payments (
    id SERIAL PRIMARY KEY,
    registration_id INT NOT NULL REFERENCES fc_registrations(id) ON DELETE CASCADE,
    order_id VARCHAR(40) NOT NULL UNIQUE,
    sp_order_id VARCHAR(60) UNIQUE,
    covers_admission BOOLEAN NOT NULL,
    covers_certificate BOOLEAN NOT NULL,
    amount NUMERIC(10, 2) NOT NULL,
    channel VARCHAR(10) NOT NULL DEFAULT 'online',
    status VARCHAR(12) NOT NULL DEFAULT 'initiated',
    method VARCHAR(60),
    bank_trx_id VARCHAR(80),
    sp_code VARCHAR(10),
    sp_message VARCHAR(255),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    verified_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_fc_payments_registration ON fc_payments(registration_id);

CREATE TABLE IF NOT EXISTS fc_certificates (
    id SERIAL PRIMARY KEY,
    registration_id INT NOT NULL UNIQUE REFERENCES fc_registrations(id) ON DELETE CASCADE,
    certificate_no VARCHAR(30) NOT NULL UNIQUE,
    holder_name VARCHAR(100) NOT NULL,
    course_name VARCHAR(150) NOT NULL,
    completed_on DATE NOT NULL,
    issued_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    revoked BOOLEAN NOT NULL DEFAULT FALSE
);

-- Added for the printed certificate template
ALTER TABLE fc_registrations ADD COLUMN IF NOT EXISTS batch_no VARCHAR(10);
ALTER TABLE fc_certificates ADD COLUMN IF NOT EXISTS course_from DATE;
ALTER TABLE fc_certificates ADD COLUMN IF NOT EXISTS batch_no VARCHAR(10);
`;

export function regNo(id) {
  return `FC-${String(id).padStart(5, '0')}`;
}

// Accepts 01XXXXXXXXX, +8801..., 8801..., spaces/dashes and Bangla digits.
export function normalizePhone(raw) {
  if (typeof raw !== 'string') return null;
  let s = raw
    .replace(/[০-৯]/g, (d) => String('০১২৩৪৫৬৭৮৯'.indexOf(d)))
    .replace(/[\s\-()]/g, '');
  if (s.startsWith('+88')) s = s.slice(3);
  else if (s.startsWith('88') && s.length === 13) s = s.slice(2);
  return /^01[3-9]\d{8}$/.test(s) ? s : null;
}

function newCertificateNo() {
  let code = '';
  for (let i = 0; i < 8; i += 1) code += CERT_ALPHABET[crypto.randomInt(CERT_ALPHABET.length)];
  return `SIH-${String(new Date().getFullYear()).slice(-2)}-${code}`;
}

function cleanText(value, max) {
  if (typeof value !== 'string') return null;
  const s = value.replace(/\s+/g, ' ').trim();
  return s && s.length <= max ? s : null;
}

async function seatsTaken(db, batch) {
  const { rows } = await db.query(
    'SELECT COUNT(*)::int AS n FROM fc_registrations WHERE batch = $1 AND admission_paid',
    [batch]
  );
  return rows[0].n;
}

/** Confirmation email for a free-course registration (when it has an email). Never throws. */
async function mailRegistration(pool, registrationId, { paid, amount = 0 }) {
  try {
    const { rows } = await pool.query('SELECT * FROM fc_registrations WHERE id = $1', [registrationId]);
    const reg = rows[0];
    if (!reg?.email) return false;
    const b = await batchByCode(pool, reg.batch).catch(() => null);
    return await sendMail(pool, {
      to: reg.email,
      kind: paid ? 'free-paid' : 'free-registered',
      ...freeRegistrationMail({ name: reg.name, regNo: regNo(reg.id), batch: reg.batch, startDate: b?.startDate ?? null, paid, amount }),
    });
  } catch (error) {
    console.error('Registration email failed:', error.message);
    return false;
  }
}

const STATUS_TO_OUTCOME = { paid: 'paid', initiated: 'pending', cancelled: 'cancelled', failed: 'failed' };

/**
 * Check a payment with shurjoPay (never trust the browser redirect) and record the result.
 * Idempotent: a payment already marked paid is left alone.
 */
async function settlePayment(pool, payment) {
  if (payment.status === 'paid' || !payment.sp_order_id) return payment.status;

  const record = await verifyPayment(payment.sp_order_id);
  if (!record) return payment.status;

  const code = String(record.sp_code);
  let status;
  if (code === SP_CODES.SUCCESS) {
    const amountOk = Math.abs(Number(record.amount) - Number(payment.amount)) < 0.01;
    const orderOk = record.customer_order_id === payment.order_id;
    if (amountOk && orderOk) {
      status = 'paid';
    } else {
      console.error('shurjoPay verification mismatch', { paymentId: payment.id, amountOk, orderOk });
      status = 'failed';
    }
  } else if (code === SP_CODES.INITIATED) {
    status = 'initiated';
  } else if (code === SP_CODES.CANCELLED) {
    status = 'cancelled';
  } else {
    status = 'failed';
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const updated = await client.query(
      `UPDATE fc_payments
          SET status = $2, sp_code = $3, sp_message = $4, method = $5, bank_trx_id = $6, verified_at = NOW()
        WHERE id = $1 AND status <> 'paid'
        RETURNING id`,
      [
        payment.id,
        status,
        code.slice(0, 10),
        String(record.sp_message ?? record.message ?? '').slice(0, 255),
        record.method ? String(record.method).slice(0, 60) : null,
        record.bank_trx_id ? String(record.bank_trx_id).slice(0, 80) : null,
      ]
    );
    if (status === 'paid' && updated.rowCount) {
      await client.query(
        `UPDATE fc_registrations
            SET admission_paid = admission_paid OR $2,
                certificate_paid = certificate_paid OR $3,
                wants_certificate = wants_certificate OR $3,
                updated_at = NOW()
          WHERE id = $1`,
        [payment.registration_id, payment.covers_admission, payment.covers_certificate]
      );
    }
    await client.query('COMMIT');
    if (status === 'paid' && updated.rowCount) {
      // After the commit, so a slow mail server never holds the payment open
      mailRegistration(pool, payment.registration_id, { paid: true, amount: Number(payment.amount) });
    }
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
  return status;
}

export class CertificateError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/** Bangladesh calendar date (YYYY-MM-DD) for "today", whatever the server's timezone */
export function todayInDhaka() {
  return new Date(Date.now() + 6 * 3600 * 1000).toISOString().slice(0, 10);
}

/**
 * Issue (or return the existing) certificate for a registration. Shared by the admin
 * "Issue certificate" button and the LMS completion approval, so every certificate is
 * stored in fc_certificates and works with the public verify link.
 * Throws CertificateError (status + message) for anything the caller should show.
 */
export async function issueCertificate(db, registrationId, { holderName: rawName, completedOn: rawDate } = {}) {
  const completedOn = typeof rawDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : todayInDhaka();
  const { rows } = await db.query('SELECT * FROM fc_registrations WHERE id = $1', [registrationId]);
  const reg = rows[0];
  if (!reg) throw new CertificateError(404, 'Registration not found');

  const existing = await db.query('SELECT certificate_no FROM fc_certificates WHERE registration_id = $1', [registrationId]);
  if (existing.rows[0]) return { certificateNo: existing.rows[0].certificate_no, existing: true };

  // The certificate template uses Latin-only fonts, so the printed name must be in English letters
  const holderName = cleanText(rawName ?? reg.name, 60);
  if (!holderName || !/^[A-Za-z][A-Za-z .'-]{1,59}$/.test(holderName)) {
    throw new CertificateError(400, 'Name on the certificate must be in English letters (A-Z), e.g. "Rahim Uddin".');
  }
  const batch = await batchByCode(db, reg.batch);
  const courseFrom = batch?.startDate || (/^\d{4}-\d{2}-\d{2}$/.test(reg.batch) ? reg.batch : completedOn);
  if (completedOn < courseFrom) {
    throw new CertificateError(400, `Completion date cannot be before the course start (${courseFrom}).`);
  }
  if (!reg.admission_paid || !reg.certificate_paid) {
    throw new CertificateError(409, 'Admission and certificate fees must both be paid first');
  }

  // Retry on the (astronomically unlikely) number collision
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const inserted = await db.query(
      `INSERT INTO fc_certificates
              (registration_id, certificate_no, holder_name, course_name, course_from, completed_on, batch_no)
            VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT DO NOTHING RETURNING certificate_no`,
      [registrationId, newCertificateNo(), holderName, FC_CONFIG.courseName, courseFrom, completedOn, reg.batch_no || batch?.batchNo || FC_CONFIG.batchNo]
    );
    if (inserted.rows[0]) return { certificateNo: inserted.rows[0].certificate_no, existing: false };
    const raced = await db.query('SELECT certificate_no FROM fc_certificates WHERE registration_id = $1', [registrationId]);
    if (raced.rows[0]) return { certificateNo: raced.rows[0].certificate_no, existing: true };
  }
  throw new CertificateError(500, 'Could not generate a certificate number');
}

/**
 * Certificate for an enrollment in any other course (bought online, cash or added by staff).
 * The fee is included in the course price, so approval is enough. Stored in fc_certificates
 * too, so the same verify link and printable page work. Returns the existing one if issued.
 */
export async function issueEnrollmentCertificate(db, enrollmentId, { holderName: rawName, completedOn: rawDate } = {}) {
  const completedOn = typeof rawDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : todayInDhaka();
  const existing = await db.query('SELECT certificate_no FROM fc_certificates WHERE enrollment_id = $1', [enrollmentId]);
  if (existing.rows[0]) return { certificateNo: existing.rows[0].certificate_no, existing: true };
  const { rows } = await db.query(
    `SELECT e.id, e.batch, st.name, c.title, c.certificate_name,
            to_char((e.created_at AT TIME ZONE 'Asia/Dhaka')::date, 'YYYY-MM-DD') AS joined_on,
            (SELECT to_char(MIN(o.verified_at AT TIME ZONE 'Asia/Dhaka')::date, 'YYYY-MM-DD') FROM lms_orders o WHERE o.enrollment_id = e.id AND o.status = 'paid') AS paid_on
       FROM lms_enrollments e JOIN lms_students st ON st.id = e.student_id JOIN lms_courses c ON c.id = e.course_id
      WHERE e.id = $1`,
    [enrollmentId]
  );
  const e = rows[0];
  if (!e) throw new CertificateError(404, 'Enrollment not found');
  const holderName = cleanText(rawName ?? e.name, 60);
  if (!holderName || !/^[A-Za-z][A-Za-z .'-]{1,59}$/.test(holderName)) {
    throw new CertificateError(400, 'Name on the certificate must be in English letters (A-Z), e.g. "Rahim Uddin".');
  }
  const courseFrom = [e.joined_on, e.paid_on].filter(Boolean).sort()[0] || completedOn;
  if (completedOn < courseFrom) throw new CertificateError(400, `Completion date cannot be before the student joined (${courseFrom}).`);
  const courseName = (e.certificate_name || e.title).trim().toUpperCase().slice(0, 150);
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const inserted = await db.query(
      `INSERT INTO fc_certificates (enrollment_id, certificate_no, holder_name, course_name, course_from, completed_on, batch_no)
            VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT DO NOTHING RETURNING certificate_no`,
      [enrollmentId, newCertificateNo(), holderName, courseName, courseFrom, completedOn, e.batch.slice(0, 10)]
    );
    if (inserted.rows[0]) return { certificateNo: inserted.rows[0].certificate_no, existing: false };
    const raced = await db.query('SELECT certificate_no FROM fc_certificates WHERE enrollment_id = $1', [enrollmentId]);
    if (raced.rows[0]) return { certificateNo: raced.rows[0].certificate_no, existing: true };
  }
  throw new CertificateError(500, 'Could not generate a certificate number');
}

const REGISTRATION_LIST_SQL = `
  SELECT r.id, r.name, r.phone, r.location, r.batch, r.wants_certificate,
         r.admission_paid, r.certificate_paid, r.created_at,
         c.certificate_no, c.revoked AS certificate_revoked,
         COALESCE(SUM(p.amount) FILTER (WHERE p.status = 'paid'), 0)::float AS amount_paid,
         COUNT(p.id) FILTER (WHERE p.status = 'initiated')::int AS pending_payments
    FROM fc_registrations r
    LEFT JOIN fc_certificates c ON c.registration_id = r.id
    LEFT JOIN fc_payments p ON p.registration_id = r.id
   WHERE ($1::text IS NULL OR r.batch = $1)
   GROUP BY r.id, c.id
   ORDER BY r.created_at DESC`;

export function registerFreeCourseRoutes(app, { pool, requireAdmin, requirePayments = requireAdmin, adminLimiter, escapeCsv }) {
  const registerLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 8,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'অনেকবার চেষ্টা করা হয়েছে। কিছুক্ষণ পর আবার চেষ্টা করুন অথবা 01835350647 নম্বরে কল করুন।' },
  });
  const publicReadLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: 60,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Too many requests. Please try again shortly.' },
  });
  const verifyLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 40,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Too many lookups. Please try again later.' },
  });

  // ---------- Public ----------

  app.get('/api/free-course/stats', publicReadLimiter, async (req, res) => {
    try {
      const b = await currentBatch(pool);
      const taken = await seatsTaken(pool, b.code);
      res.json({
        batch: b.code,
        batchNo: b.batchNo,
        startDate: b.startDate,
        endDate: b.endDate,
        classTime: b.classTime,
        orientationTime: b.orientationTime,
        admissionOpen: b.admissionOpen,
        seatsTotal: b.seats,
        seatsTaken: taken,
        seatsLeft: Math.max(b.seats - taken, 0),
        admissionFee: FC_CONFIG.admissionFee,
        certificateFee: FC_CONFIG.certificateFee,
        onlinePayment: isShurjoPayConfigured(),
      });
    } catch (error) {
      console.error('Error reading free course stats:', error);
      res.status(500).json({ error: 'Failed to load seat information' });
    }
  });

  app.post('/api/free-course/register', registerLimiter, async (req, res) => {
    const { name, phone, location, payNow, certificate, website, email } = req.body ?? {};

    // Honeypot: pretend success so bots don't learn they were filtered
    if (website) return res.status(201).json({ success: true, regNo: 'FC-00000' });

    const cleanName = cleanText(name, LIMITS.name);
    const cleanLocation = cleanText(location, LIMITS.location);
    const cleanPhone = normalizePhone(phone);
    if (!cleanName || cleanName.length < 2) return res.status(400).json({ error: 'সঠিক নাম লিখুন।' });
    if (!cleanPhone) return res.status(400).json({ error: 'সঠিক মোবাইল নম্বর লিখুন (যেমন 01XXXXXXXXX)।' });
    if (!cleanLocation) return res.status(400).json({ error: 'আপনার এলাকা নির্বাচন করুন।' });
    // Optional: confirmation (and later the portal login) is emailed here
    const rawEmail = String(email ?? '').trim();
    const cleanMail = rawEmail ? cleanEmail(rawEmail) : null;
    if (rawEmail && !cleanMail) return res.status(400).json({ error: 'সঠিক ইমেইল ঠিকানা লিখুন, অথবা ঘরটি খালি রাখুন।' });

    const wantsCertificate = certificate === true;
    const wantsToPay = payNow === true;
    if (wantsToPay && !isShurjoPayConfigured()) {
      return res.status(503).json({ error: 'অনলাইন পেমেন্ট এই মুহূর্তে বন্ধ আছে। রেজিস্ট্রেশন করে সেন্টারে পেমেন্ট করুন।' });
    }

    const batch = await currentBatch(pool);
    if (!batch.admissionOpen) {
      return res.status(409).json({ error: 'এই মুহূর্তে ভর্তি বন্ধ আছে। পরের ব্যাচের তথ্যের জন্য 01835350647 নম্বরে কল করুন।' });
    }

    let registration;
    let payment;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // One registration per phone per batch. An existing registration keeps its name
      // (so nobody can rename someone else's entry); admins can correct it.
      // Look up first so repeat visits don't burn registration numbers
      const findExisting = () =>
        client.query('SELECT * FROM fc_registrations WHERE batch = $1 AND phone = $2 FOR UPDATE', [batch.code, cleanPhone]);
      let found = await findExisting();
      if (found.rows[0]) {
        registration = { ...found.rows[0], inserted: false };
        if (wantsCertificate && !registration.wants_certificate) {
          await client.query('UPDATE fc_registrations SET wants_certificate = TRUE, updated_at = NOW() WHERE id = $1', [
            registration.id,
          ]);
          registration.wants_certificate = true;
        }
      } else {
        const created = await client.query(
          `INSERT INTO fc_registrations (name, phone, location, batch, batch_no, wants_certificate, email)
                VALUES ($1, $2, $3, $4, $5, $6, $7)
           ON CONFLICT (batch, phone) DO NOTHING
           RETURNING *`,
          [cleanName, cleanPhone, cleanLocation, batch.code, batch.batchNo, wantsCertificate, cleanMail]
        );
        if (created.rows[0]) {
          registration = { ...created.rows[0], inserted: true };
        } else {
          // Lost a race with a simultaneous submit for the same phone
          found = await findExisting();
          registration = { ...found.rows[0], inserted: false };
        }
      }
      const taken = await seatsTaken(client, batch.code);
      const seatsFull = taken >= batch.seats;

      if (!wantsToPay) {
        await client.query('COMMIT');
        // Only a new registration: an existing one keeps the details it was made with
        if (registration.inserted && cleanMail) mailRegistration(pool, registration.id, { paid: false });
        return res.status(registration.inserted ? 201 : 200).json({
          success: true,
          regNo: regNo(registration.id),
          existing: !registration.inserted,
          admissionPaid: registration.admission_paid,
          seatsFull,
        });
      }

      const owesAdmission = !registration.admission_paid;
      const owesCertificate = wantsCertificate && !registration.certificate_paid;
      if (!owesAdmission && !owesCertificate) {
        await client.query('COMMIT');
        return res.status(409).json({
          error: 'এই নম্বরের ভর্তি ফি আগেই পরিশোধ করা হয়েছে।',
          regNo: regNo(registration.id),
        });
      }
      if (owesAdmission && seatsFull) {
        await client.query('COMMIT');
        return res.status(409).json({
          error: 'এই ব্যাচের সব আসন পূর্ণ হয়ে গেছে। আপনার রেজিস্ট্রেশন অপেক্ষমাণ তালিকায় রাখা হয়েছে, আমরা পরের ব্যাচের জন্য যোগাযোগ করব।',
          regNo: regNo(registration.id),
        });
      }

      // The amount is decided here, never by the browser
      const amount =
        (owesAdmission ? FC_CONFIG.admissionFee : 0) + (owesCertificate ? FC_CONFIG.certificateFee : 0);
      const orderId = `FC${registration.id}T${Date.now().toString(36)}`.toUpperCase();
      const inserted = await client.query(
        `INSERT INTO fc_payments (registration_id, order_id, covers_admission, covers_certificate, amount)
              VALUES ($1, $2, $3, $4, $5) RETURNING *`,
        [registration.id, orderId, owesAdmission, owesCertificate, amount]
      );
      payment = inserted.rows[0];
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      console.error('Error saving free course registration:', error);
      return res.status(500).json({ error: 'রেজিস্ট্রেশন সংরক্ষণ করা যায়নি। আবার চেষ্টা করুন অথবা 01835350647 নম্বরে কল করুন।' });
    } finally {
      client.release();
    }

    try {
      const { checkoutUrl, spOrderId } = await createPayment({
        orderId: payment.order_id,
        amount: Number(payment.amount),
        returnUrl: returnUrl(req),
        cancelUrl: returnUrl(req),
        customer: { name: registration.name, phone: registration.phone, address: registration.location },
        clientIp: req.ip,
      });
      await pool.query('UPDATE fc_payments SET sp_order_id = $2 WHERE id = $1', [payment.id, spOrderId]);
      return res.status(201).json({
        success: true,
        regNo: regNo(registration.id),
        existing: !registration.inserted,
        amount: Number(payment.amount),
        checkoutUrl,
      });
    } catch (error) {
      console.error('Error starting shurjoPay payment:', error);
      await pool
        .query("UPDATE fc_payments SET status = 'failed', sp_message = $2 WHERE id = $1", [
          payment.id,
          String(error.message).slice(0, 255),
        ])
        .catch(() => {});
      return res.status(502).json({
        error: 'পেমেন্ট শুরু করা যায়নি। আপনার রেজিস্ট্রেশন সংরক্ষিত আছে — একটু পর আবার চেষ্টা করুন অথবা সেন্টারে পেমেন্ট করুন।',
        regNo: regNo(registration.id),
      });
    }
  });

  // shurjoPay redirects the student here (both return_url and cancel_url) with ?order_id=<sp_order_id>
  app.get('/api/free-course/payment/return', publicReadLimiter, async (req, res) => {
    const back = (params) => res.redirect(303, `${siteUrl(req)}/#free-computer?${new URLSearchParams(params)}`);
    const spOrderId = typeof req.query.order_id === 'string' ? req.query.order_id.trim().slice(0, 60) : '';
    if (!spOrderId) return back({ payment: 'failed' });

    try {
      const { rows } = await pool.query('SELECT * FROM fc_payments WHERE sp_order_id = $1', [spOrderId]);
      const payment = rows[0];
      if (!payment) return back({ payment: 'failed' });
      const status = await settlePayment(pool, payment);
      return back({ payment: STATUS_TO_OUTCOME[status] || 'failed', reg: regNo(payment.registration_id) });
    } catch (error) {
      console.error('Error verifying shurjoPay payment:', error);
      return back({ payment: 'pending' });
    }
  });

  app.get('/api/certificates/:no', verifyLimiter, async (req, res) => {
    const no = String(req.params.no || '').trim().toUpperCase();
    if (!/^[A-Z0-9-]{6,30}$/.test(no)) return res.status(404).json({ valid: false });
    try {
      const { rows } = await pool.query(
        `SELECT c.certificate_no, c.holder_name, c.course_name, c.batch_no,
                to_char(c.course_from, 'YYYY-MM-DD') AS course_from,
                to_char(c.completed_on, 'YYYY-MM-DD') AS completed_on, c.issued_at, c.revoked, r.id AS registration_id
           FROM fc_certificates c LEFT JOIN fc_registrations r ON r.id = c.registration_id
          WHERE c.certificate_no = $1`,
        [no]
      );
      const cert = rows[0];
      if (!cert) return res.status(404).json({ valid: false });
      if (cert.revoked) return res.json({ valid: false, revoked: true, certificateNo: cert.certificate_no });
      res.json({
        valid: true,
        certificateNo: cert.certificate_no,
        name: cert.holder_name,
        course: cert.course_name,
        courseFrom: cert.course_from,
        completedOn: cert.completed_on,
        batchNo: cert.batch_no,
        issuedAt: cert.issued_at,
        regNo: cert.registration_id ? regNo(cert.registration_id) : null,
      });
    } catch (error) {
      console.error('Error verifying certificate:', error);
      res.status(500).json({ error: 'Verification failed. Please try again.' });
    }
  });

  // ---------- Admin ----------

  const adminBase = '/api/free-course/admin';

  app.get(`${adminBase}/registrations`, adminLimiter, requirePayments, async (req, res) => {
    // ?batch=all lists every batch; default is the current batch
    const q = typeof req.query.batch === 'string' ? req.query.batch.slice(0, 20) : '';
    try {
      const current = await currentBatch(pool);
      const batch = q === 'all' ? null : q || current.code;
      const shown = (batch && (await batchByCode(pool, batch))) || current;
      const [list, taken] = await Promise.all([
        pool.query(REGISTRATION_LIST_SQL, [batch]),
        seatsTaken(pool, shown.code),
      ]);
      res.json({
        batch: shown.code,
        seatsTotal: shown.seats,
        seatsTaken: taken,
        registrations: list.rows.map((r) => ({ ...r, reg_no: regNo(r.id) })),
      });
    } catch (error) {
      console.error('Error listing registrations:', error);
      res.status(500).json({ error: 'Failed to load registrations' });
    }
  });

  app.get(`${adminBase}/registrations/export`, adminLimiter, requirePayments, async (req, res) => {
    try {
      const { rows } = await pool.query(REGISTRATION_LIST_SQL, [null]);
      const headers = [
        'reg_no', 'name', 'phone', 'location', 'batch', 'admission_paid', 'wants_certificate',
        'certificate_paid', 'amount_paid', 'pending_payments', 'certificate_no', 'created_at',
      ];
      const lines = [headers.join(',')];
      for (const r of rows) {
        const row = { ...r, reg_no: regNo(r.id) };
        lines.push(headers.map((h) => escapeCsv(row[h])).join(','));
      }
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="free_course_registrations.csv"');
      // BOM so Excel shows Bangla text correctly
      res.send('﻿' + lines.join('\n'));
    } catch (error) {
      console.error('Error exporting registrations:', error);
      res.status(500).json({ error: 'Failed to export registrations' });
    }
  });

  // Fix a typo in the name/location before a certificate is issued
  app.patch(`${adminBase}/registrations/:id`, adminLimiter, requireAdmin, async (req, res) => {
    const id = Number(req.params.id);
    const cleanName = cleanText(req.body?.name, LIMITS.name);
    const cleanLocation = req.body?.location === undefined ? undefined : cleanText(req.body.location, LIMITS.location);
    if (!Number.isInteger(id) || !cleanName || cleanLocation === null) {
      return res.status(400).json({ error: 'Valid name (and location, if given) required' });
    }
    try {
      const { rowCount } = await pool.query(
        `UPDATE fc_registrations SET name = $2, location = COALESCE($3, location), updated_at = NOW() WHERE id = $1`,
        [id, cleanName, cleanLocation ?? null]
      );
      if (!rowCount) return res.status(404).json({ error: 'Registration not found' });
      res.json({ success: true });
    } catch (error) {
      console.error('Error updating registration:', error);
      res.status(500).json({ error: 'Failed to update registration' });
    }
  });

  // Record a cash payment taken at the center
  app.post(`${adminBase}/registrations/:id/cash`, adminLimiter, requirePayments, async (req, res) => {
    const id = Number(req.params.id);
    const admission = req.body?.admission === true;
    const certificate = req.body?.certificate === true;
    if (!Number.isInteger(id) || (!admission && !certificate)) {
      return res.status(400).json({ error: 'Choose admission and/or certificate' });
    }
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query('SELECT * FROM fc_registrations WHERE id = $1 FOR UPDATE', [id]);
      const reg = rows[0];
      if (!reg) {
        await client.query('ROLLBACK');
        return res.status(404).json({ error: 'Registration not found' });
      }
      const coversAdmission = admission && !reg.admission_paid;
      const coversCertificate = certificate && !reg.certificate_paid;
      if (!coversAdmission && !coversCertificate) {
        await client.query('ROLLBACK');
        return res.status(409).json({ error: 'Already paid' });
      }
      const amount =
        (coversAdmission ? FC_CONFIG.admissionFee : 0) + (coversCertificate ? FC_CONFIG.certificateFee : 0);
      await client.query(
        `INSERT INTO fc_payments (registration_id, order_id, covers_admission, covers_certificate, amount, channel, status, verified_at)
              VALUES ($1, $2, $3, $4, $5, 'cash', 'paid', NOW())`,
        [id, `CASH${id}T${Date.now().toString(36)}`.toUpperCase(), coversAdmission, coversCertificate, amount]
      );
      await client.query(
        `UPDATE fc_registrations
            SET admission_paid = admission_paid OR $2, certificate_paid = certificate_paid OR $3,
                wants_certificate = wants_certificate OR $3, updated_at = NOW()
          WHERE id = $1`,
        [id, coversAdmission, coversCertificate]
      );
      await client.query('COMMIT');
      res.json({ success: true, amount });
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      console.error('Error recording cash payment:', error);
      res.status(500).json({ error: 'Failed to record payment' });
    } finally {
      client.release();
    }
  });

  // Issue the official digital certificate after the student completes the course
  app.post(`${adminBase}/registrations/:id/certificate`, adminLimiter, requireAdmin, async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id)) return res.status(400).json({ error: 'Invalid registration' });
    try {
      const result = await issueCertificate(pool, id, req.body ?? {});
      res.status(result.existing ? 200 : 201).json(result);
    } catch (error) {
      if (error instanceof CertificateError) return res.status(error.status).json({ error: error.message });
      console.error('Error issuing certificate:', error);
      res.status(500).json({ error: 'Failed to issue certificate' });
    }
  });

  // Re-check payments where the student closed the browser before returning from shurjoPay
  app.post(`${adminBase}/payments/reverify`, adminLimiter, requirePayments, async (req, res) => {
    try {
      const { rows } = await pool.query(
        `SELECT * FROM fc_payments
          WHERE status = 'initiated' AND sp_order_id IS NOT NULL AND created_at > NOW() - INTERVAL '7 days'
          ORDER BY created_at LIMIT 100`
      );
      const counts = { checked: 0, paid: 0, failed: 0, cancelled: 0, initiated: 0, errors: 0 };
      for (const payment of rows) {
        try {
          const status = await settlePayment(pool, payment);
          counts.checked += 1;
          counts[status] = (counts[status] || 0) + 1;
        } catch (error) {
          counts.errors += 1;
          console.error('Re-verify failed for payment', payment.id, error.message);
        }
      }
      res.json(counts);
    } catch (error) {
      console.error('Error re-verifying payments:', error);
      res.status(500).json({ error: 'Failed to re-verify payments' });
    }
  });
}
