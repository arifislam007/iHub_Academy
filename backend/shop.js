// Selling courses: a course list on the website and in the student portal, payment with
// shurjoPay, and automatic enrollment once shurjoPay confirms the payment.
//
// - Website: name + mobile → pay → enrolled. A brand-new student is shown their login PIN
//   once, on the page shurjoPay returns to. Someone who already has a login keeps their PIN.
// - Portal: a logged-in student buys another course with the same mobile + PIN.
// - The price is decided on the server; a payment counts only after shurjoPay verifies it
//   (amount and our order id must match). The certificate is included in the course fee.
import crypto from 'node:crypto';
import rateLimit from 'express-rate-limit';
import { createPayment, verifyPayment, isShurjoPayConfigured, SP_CODES } from './shurjopay.js';
import { normalizePhone, siteUrl, returnBaseUrl } from './freeCourse.js';
import { hashSecret, HttpError } from './authUtil.js';
import { generatePin } from './lms.js';
import { cleanEmail, maskEmail, sendMail, purchaseMail, cashRequestMail, portalUrl } from './mailer.js';
import { makeScopeGuard } from './access.js';

export const SHOP_SCHEMA_SQL = `
ALTER TABLE lms_courses ADD COLUMN IF NOT EXISTS price NUMERIC(10, 2) NOT NULL DEFAULT 0;
ALTER TABLE lms_courses ADD COLUMN IF NOT EXISTS on_sale BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE lms_courses ADD COLUMN IF NOT EXISTS sale_batch VARCHAR(20);
ALTER TABLE lms_courses ADD COLUMN IF NOT EXISTS certificate_name VARCHAR(150);

-- One purchase of one course (online, cash at the centre, or free)
CREATE TABLE IF NOT EXISTS lms_orders (
    id SERIAL PRIMARY KEY,
    order_id VARCHAR(40) NOT NULL UNIQUE,
    sp_order_id VARCHAR(60) UNIQUE,
    course_id INT NOT NULL REFERENCES lms_courses(id),
    name VARCHAR(100) NOT NULL,
    phone VARCHAR(11) NOT NULL,
    batch VARCHAR(20) NOT NULL,
    amount NUMERIC(10, 2) NOT NULL,
    channel VARCHAR(10) NOT NULL DEFAULT 'online',
    source VARCHAR(10) NOT NULL DEFAULT 'web',
    status VARCHAR(12) NOT NULL DEFAULT 'initiated',
    method VARCHAR(60),
    bank_trx_id VARCHAR(80),
    sp_code VARCHAR(10),
    sp_message VARCHAR(255),
    return_token VARCHAR(64) UNIQUE,
    enrollment_id INT REFERENCES lms_enrollments(id) ON DELETE SET NULL,
    pin_issued BOOLEAN NOT NULL DEFAULT FALSE,
    recorded_by VARCHAR(100),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    verified_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_lms_orders_course ON lms_orders(course_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_lms_orders_phone ON lms_orders(phone);

-- Certificates for any course: free-course ones keep registration_id, others use enrollment_id
ALTER TABLE fc_certificates ALTER COLUMN registration_id DROP NOT NULL;
ALTER TABLE fc_certificates ADD COLUMN IF NOT EXISTS enrollment_id INT UNIQUE REFERENCES lms_enrollments(id) ON DELETE SET NULL;

-- Confirmation email for an order: the buyer's address, when it was sent, and whether the first PIN went in it
ALTER TABLE lms_orders ADD COLUMN IF NOT EXISTS email VARCHAR(254);
ALTER TABLE lms_orders ADD COLUMN IF NOT EXISTS mail_sent_at TIMESTAMPTZ;
ALTER TABLE lms_orders ADD COLUMN IF NOT EXISTS pin_emailed BOOLEAN NOT NULL DEFAULT FALSE;

-- Campaign landing pages: one template, content + sections in JSON, linked to one course
CREATE TABLE IF NOT EXISTS lms_campaigns (
    id SERIAL PRIMARY KEY,
    slug VARCHAR(60) NOT NULL UNIQUE,
    course_id INT NOT NULL REFERENCES lms_courses(id),
    title VARCHAR(150) NOT NULL,
    status VARCHAR(10) NOT NULL DEFAULT 'draft',
    content JSONB NOT NULL DEFAULT '{}'::jsonb,
    offer_price NUMERIC(10, 2),
    offer_ends_at TIMESTAMPTZ,
    starts_at TIMESTAMPTZ,
    ends_at TIMESTAMPTZ,
    banner_file VARCHAR(80),
    views INT NOT NULL DEFAULT 0,
    created_by VARCHAR(100),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Coupon codes: % or fixed taka off, optionally only for some courses / campaigns
CREATE TABLE IF NOT EXISTS lms_coupons (
    id SERIAL PRIMARY KEY,
    code VARCHAR(30) NOT NULL UNIQUE,
    kind VARCHAR(8) NOT NULL,
    value NUMERIC(10, 2) NOT NULL,
    course_ids INT[],
    campaign_ids INT[],
    starts_at TIMESTAMPTZ,
    expires_at TIMESTAMPTZ,
    max_uses INT,
    active BOOLEAN NOT NULL DEFAULT TRUE,
    note VARCHAR(200),
    created_by VARCHAR(100),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- What a purchase came with: list price, campaign, coupon and discount
ALTER TABLE lms_orders ADD COLUMN IF NOT EXISTS list_price NUMERIC(10, 2);
ALTER TABLE lms_orders ADD COLUMN IF NOT EXISTS discount NUMERIC(10, 2) NOT NULL DEFAULT 0;
ALTER TABLE lms_orders ADD COLUMN IF NOT EXISTS campaign_id INT REFERENCES lms_campaigns(id) ON DELETE SET NULL;
ALTER TABLE lms_orders ADD COLUMN IF NOT EXISTS coupon_id INT REFERENCES lms_coupons(id) ON DELETE SET NULL;
ALTER TABLE lms_orders ADD COLUMN IF NOT EXISTS coupon_code VARCHAR(30);
CREATE INDEX IF NOT EXISTS idx_lms_orders_campaign ON lms_orders(campaign_id);
CREATE INDEX IF NOT EXISTS idx_lms_orders_coupon ON lms_orders(coupon_id);
`;

const money = (v) => Math.round(Number(v) * 100) / 100;

export const publicSaleCourse = (c) => ({
  slug: c.slug,
  title: c.title,
  titleBn: c.title_bn,
  description: c.description || '',
  price: money(c.price),
  batch: c.batch_code,
  batchStart: c.batch_start ?? null,
  days: c.days ?? null,
});

// Buyers join the course's current batch, and only while its admission is open
const SALE_SELECT = `
  SELECT c.*, b.code AS batch_code, to_char(b.start_date, 'YYYY-MM-DD') AS batch_start,
         (SELECT COUNT(*)::int FROM lms_modules m WHERE m.course_id = c.id) AS days
    FROM lms_courses c JOIN fc_batches b ON b.course_id = c.id AND b.is_current AND b.admission_open
   WHERE c.status = 'published' AND c.on_sale AND c.source <> 'builtin'`;

// ---------- pricing: campaign offer price, then coupon ----------

/** Offer price of a campaign right now (null when there is none or it has ended). */
export function activeOffer(campaign, now = new Date()) {
  if (!campaign || campaign.offer_price === null || campaign.offer_price === undefined) return null;
  if (campaign.offer_ends_at && new Date(campaign.offer_ends_at) <= now) return null;
  return money(campaign.offer_price);
}

/** Uses that count against max_uses: paid, payments started in the last 30 minutes, and cash requests of the last 7 days. */
export async function couponUses(db, couponId) {
  const { rows } = await db.query(
    `SELECT COUNT(*)::int AS n FROM lms_orders WHERE coupon_id = $1
        AND (status = 'paid' OR (status = 'initiated' AND created_at > NOW() - INTERVAL '30 minutes')
             OR (status = 'cash_due' AND created_at > NOW() - INTERVAL '7 days'))`,
    [couponId]
  );
  return rows[0].n;
}

/** Why a coupon cannot be used here (Bangla, shown to buyers), or null if it can. */
async function couponProblem(db, coupon, courseId, campaignId) {
  const now = new Date();
  if (!coupon || !coupon.active) return 'এই কুপন কোডটি সঠিক নয়।';
  if (coupon.starts_at && new Date(coupon.starts_at) > now) return 'এই কুপন এখনো চালু হয়নি।';
  if (coupon.expires_at && new Date(coupon.expires_at) <= now) return 'এই কুপনের মেয়াদ শেষ হয়ে গেছে।';
  if (coupon.course_ids?.length && !coupon.course_ids.includes(courseId)) return 'এই কুপন এই কোর্সে প্রযোজ্য নয়।';
  if (coupon.campaign_ids?.length && !coupon.campaign_ids.includes(campaignId)) return 'এই কুপন এই অফারে প্রযোজ্য নয়।';
  if (coupon.max_uses !== null && coupon.max_uses !== undefined && (await couponUses(db, coupon.id)) >= coupon.max_uses) {
    return 'এই কুপনের সব ব্যবহার শেষ হয়ে গেছে।';
  }
  return null;
}

export const cleanCouponCode = (v) => String(v ?? '').toUpperCase().replace(/\s+/g, '').slice(0, 30);

/**
 * The price a buyer pays: course fee → campaign offer price (if running) → coupon.
 * Always computed on the server. A wrong coupon gives couponError (the price stays without it).
 */
export async function priceQuote(db, course, { campaign = null, couponCode = '' } = {}) {
  const listPrice = money(course.price);
  const offer = activeOffer(campaign);
  const base = offer !== null && offer < listPrice ? offer : listPrice;
  const out = {
    listPrice,
    offerPrice: offer !== null && offer < listPrice ? offer : null,
    offerEndsAt: offer !== null ? campaign.offer_ends_at : null,
    coupon: null,
    couponError: null,
    discount: money(listPrice - base),
    final: base,
  };
  const code = cleanCouponCode(couponCode);
  if (!code) return out;
  const { rows } = await db.query('SELECT * FROM lms_coupons WHERE code = $1', [code]);
  const coupon = rows[0];
  const problem = await couponProblem(db, coupon, course.id, campaign?.id ?? null);
  if (problem) return { ...out, couponError: problem };
  if (base <= 0) return { ...out, couponError: 'এই কোর্স ইতিমধ্যেই ফ্রি।' };
  const off = coupon.kind === 'percent' ? Math.round(base * Number(coupon.value)) / 100 : money(coupon.value);
  const final = Math.max(0, money(base - off));
  return {
    ...out,
    coupon: { id: coupon.id, code: coupon.code, kind: coupon.kind, value: money(coupon.value), saved: money(base - final) },
    discount: money(listPrice - final),
    final,
  };
}

/** What the buyer sees of a quote (no internal ids). */
export const publicQuote = (q) => ({
  listPrice: q.listPrice,
  offerPrice: q.offerPrice,
  offerEndsAt: q.offerEndsAt,
  coupon: q.coupon ? { code: q.coupon.code, kind: q.coupon.kind, value: q.coupon.value, saved: q.coupon.saved } : null,
  couponError: q.couponError,
  discount: q.discount,
  final: q.final,
});

// A campaign can sell its course even if the course is not "on sale" elsewhere
export const CAMPAIGN_COURSE_SELECT = `
  SELECT c.*, b.code AS batch_code, to_char(b.start_date, 'YYYY-MM-DD') AS batch_start,
         (SELECT COUNT(*)::int FROM lms_modules m WHERE m.course_id = c.id) AS days
    FROM lms_courses c LEFT JOIN fc_batches b ON b.course_id = c.id AND b.is_current AND b.admission_open
   WHERE c.id = $1`;

/** Is a campaign open for buying right now? (live, inside its dates) */
export function campaignOpen(campaign, now = new Date()) {
  if (!campaign || campaign.status !== 'live') return false;
  if (campaign.starts_at && new Date(campaign.starts_at) > now) return false;
  if (campaign.ends_at && new Date(campaign.ends_at) <= now) return false;
  return true;
}

/** Create the student login (if new) and the enrollment for a paid order. Inside a transaction. */
async function enrollFromOrder(client, order) {
  const st = await client.query(
    `INSERT INTO lms_students (phone, name) VALUES ($1, $2)
     ON CONFLICT (phone) DO UPDATE SET updated_at = NOW() RETURNING *`,
    [order.phone, order.name]
  );
  const student = st.rows[0];
  let enr = await client.query(
    `INSERT INTO lms_enrollments (student_id, course_id, batch) VALUES ($1, $2, $3)
     ON CONFLICT (student_id, course_id, batch) DO NOTHING RETURNING id`,
    [student.id, order.course_id, order.batch]
  );
  if (!enr.rows[0]) {
    enr = await client.query('SELECT id FROM lms_enrollments WHERE student_id = $1 AND course_id = $2 AND batch = $3', [student.id, order.course_id, order.batch]);
  }
  await client.query('UPDATE lms_orders SET enrollment_id = $2 WHERE id = $1', [order.id, enr.rows[0].id]);
  return enr.rows[0].id;
}

/**
 * After an order is paid: email the confirmation (once). A brand-new student gets their first PIN in it,
 * and the email becomes their login email. If the mail fails, the PIN is taken back so the
 * order page can show one instead.
 */
export async function notifyPaidOrder(pool, orderId) {
  const claim = await pool.query(
    `UPDATE lms_orders SET mail_sent_at = NOW() WHERE id = $1 AND status = 'paid' AND email IS NOT NULL AND mail_sent_at IS NULL RETURNING *`,
    [orderId]
  );
  const order = claim.rows[0];
  if (!order) return false;
  const course = (await pool.query('SELECT title, title_bn FROM lms_courses WHERE id = $1', [order.course_id])).rows[0];
  let pin = null;
  let student = null;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    student = (await client.query('SELECT * FROM lms_students WHERE phone = $1 FOR UPDATE', [order.phone])).rows[0];
    const fresh = (await client.query('SELECT pin_issued FROM lms_orders WHERE id = $1 FOR UPDATE', [order.id])).rows[0];
    if (student && !student.pin_hash && !fresh.pin_issued) {
      pin = generatePin();
      const free = !(await client.query('SELECT 1 FROM lms_students WHERE lower(email) = $1 AND id <> $2', [order.email, student.id])).rows[0];
      await client.query(
        `UPDATE lms_students SET pin_hash = $2, email = COALESCE(email, $3), updated_at = NOW() WHERE id = $1`,
        [student.id, await hashSecret(pin), free ? order.email : null]
      );
      await client.query('UPDATE lms_orders SET pin_issued = TRUE, pin_emailed = TRUE WHERE id = $1', [order.id]);
      if (free && !student.email) student.email = order.email;
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    await pool.query('UPDATE lms_orders SET mail_sent_at = NULL WHERE id = $1', [order.id]).catch(() => {});
    throw error;
  } finally {
    client.release();
  }
  const sent = await sendMail(pool, {
    to: order.email,
    kind: 'purchase',
    ...purchaseMail({
      name: order.name,
      courseTitle: course?.title_bn || course?.title || '',
      batch: order.batch,
      amount: money(order.amount),
      orderId: order.order_id,
      login: { phone: order.phone, email: student?.email ?? null, pin, portalUrl: portalUrl() },
    }),
  });
  if (!sent) {
    await pool.query('UPDATE lms_orders SET mail_sent_at = NULL WHERE id = $1', [order.id]);
    if (pin) {
      await pool.query('UPDATE lms_orders SET pin_issued = FALSE, pin_emailed = FALSE WHERE id = $1', [order.id]);
      await pool.query('UPDATE lms_students SET pin_hash = NULL WHERE id = $1', [student.id]);
    }
  }
  return sent;
}

/** Mark an order paid (free / cash / verified online) and enroll the student. Idempotent. */
export async function completeOrder(pool, orderId, fields = {}) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query('SELECT * FROM lms_orders WHERE id = $1 FOR UPDATE', [orderId]);
    const order = rows[0];
    if (!order) throw new HttpError(404, 'Order not found');
    if (order.status !== 'paid') {
      await client.query(
        `UPDATE lms_orders SET status = 'paid', verified_at = NOW(), sp_code = COALESCE($2, sp_code), sp_message = COALESCE($3, sp_message),
                method = COALESCE($4, method), bank_trx_id = COALESCE($5, bank_trx_id) WHERE id = $1`,
        [order.id, fields.spCode ?? null, fields.spMessage ?? null, fields.method ?? null, fields.bankTrxId ?? null]
      );
    }
    const enrollmentId = order.enrollment_id ?? (await enrollFromOrder(client, order));
    await client.query('COMMIT');
    // Outside the transaction: a slow mail server must not hold the order locked
    await notifyPaidOrder(pool, order.id).catch((e) => console.error('Order email failed:', e.message));
    return enrollmentId;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

/** Ask shurjoPay for the real status of an online order and record it (never trust the redirect). */
export async function settleOrder(pool, order) {
  if (order.status === 'paid' || !order.sp_order_id || order.channel !== 'online') return order.status;
  const record = await verifyPayment(order.sp_order_id);
  if (!record) return order.status;
  const code = String(record.sp_code);
  const detail = {
    spCode: code.slice(0, 10),
    spMessage: String(record.sp_message ?? record.message ?? '').slice(0, 255),
    method: record.method ? String(record.method).slice(0, 60) : null,
    bankTrxId: record.bank_trx_id ? String(record.bank_trx_id).slice(0, 80) : null,
  };
  if (code === SP_CODES.SUCCESS) {
    const amountOk = Math.abs(Number(record.amount) - Number(order.amount)) < 0.01;
    const orderOk = record.customer_order_id === order.order_id;
    if (amountOk && orderOk) {
      await completeOrder(pool, order.id, detail);
      return 'paid';
    }
    console.error('shurjoPay verification mismatch (course order)', { orderId: order.id, amountOk, orderOk });
  }
  const status = code === SP_CODES.SUCCESS ? 'failed' : code === SP_CODES.INITIATED ? 'initiated' : code === SP_CODES.CANCELLED ? 'cancelled' : 'failed';
  await pool.query(
    `UPDATE lms_orders SET status = $2, sp_code = $3, sp_message = $4, method = $5, bank_trx_id = $6, verified_at = NOW()
      WHERE id = $1 AND status <> 'paid'`,
    [order.id, status, detail.spCode, detail.spMessage, detail.method, detail.bankTrxId]
  );
  return status;
}

export function registerShopRoutes(app, { pool, requireStudent, requireLmsHeader, requireAdmin, requireTrainer, requirePayments = requireAdmin }) {
  const scopeGuard = makeScopeGuard(pool);
  const limit = (windowMs, n, message) => rateLimit({ windowMs, limit: n, standardHeaders: 'draft-7', legacyHeaders: false, message: { error: message } });
  const buyLimiter = limit(15 * 60 * 1000, 10, 'অনেকবার চেষ্টা করা হয়েছে। কিছুক্ষণ পর আবার চেষ্টা করুন অথবা 01835350647 নম্বরে কল করুন।');
  const readLimiter = limit(60 * 1000, 60, 'Too many requests. Please try again shortly.');
  const staffLimiter = limit(15 * 60 * 1000, 400, 'Too many requests. Please try again later.');

  const wrap = (fn) => async (req, res) => {
    try {
      await fn(req, res);
    } catch (error) {
      if (error instanceof HttpError) return res.status(error.status).json({ error: error.message });
      console.error(`Shop ${req.method} ${req.path} failed:`, error);
      res.status(500).json({ error: 'সার্ভারে সমস্যা হয়েছে। আবার চেষ্টা করুন অথবা 01835350647 নম্বরে কল করুন।' });
    }
  };

  /** Courses that can be bought now: published, on sale, with an open batch. */
  const saleCourses = () => pool.query(`${SALE_SELECT} ORDER BY c.price, c.title`);

  async function saleCourse(slug) {
    const { rows } = await pool.query(`${SALE_SELECT} AND c.slug = $1`, [String(slug || '').slice(0, 60)]);
    if (!rows[0]) throw new HttpError(404, 'এই কোর্সে এখন ভর্তি চলছে না।');
    return rows[0];
  }

  /** Already in this course (any batch, not withdrawn)? */
  const alreadyIn = async (courseId, phone) =>
    (await pool.query(
      `SELECT 1 FROM lms_enrollments e JOIN lms_students st ON st.id = e.student_id
        WHERE e.course_id = $1 AND st.phone = $2 AND e.status <> 'withdrawn' LIMIT 1`,
      [courseId, phone]
    )).rowCount > 0;

  /** "I'll pay cash at the centre": saved as cash_due; one open request per mobile and course. */
  async function startCashRequest(course, { name, phone, email, source, campaign, quote }) {
    const open = await pool.query(
      `SELECT return_token, amount, order_id FROM lms_orders WHERE course_id = $1 AND phone = $2 AND status = 'cash_due' ORDER BY id DESC LIMIT 1`,
      [course.id, phone]
    );
    if (open.rows[0]) return { token: open.rows[0].return_token, cashDue: true, amount: money(open.rows[0].amount), orderId: open.rows[0].order_id, existing: true };
    const token = crypto.randomBytes(24).toString('base64url');
    const { rows } = await pool.query(
      `INSERT INTO lms_orders (order_id, course_id, name, phone, batch, amount, channel, source, status, return_token,
                              list_price, discount, campaign_id, coupon_id, coupon_code, email)
            VALUES ($1, $2, $3, $4, $5, $6, 'cash', $7, 'cash_due', $8, $9, $10, $11, $12, $13, $14) RETURNING *`,
      [
        `CR${course.id}T${Date.now().toString(36)}${crypto.randomBytes(2).toString('hex')}`.toUpperCase(),
        course.id, name, phone, course.batch_code, quote.final, source, token,
        quote.listPrice, quote.discount, campaign?.id ?? null, quote.coupon?.id ?? null, quote.coupon?.code ?? null, email,
      ]
    );
    const order = rows[0];
    if (email) {
      sendMail(pool, {
        to: email,
        kind: 'cash-request',
        ...cashRequestMail({ name, courseTitle: course.title_bn || course.title, batch: order.batch, amount: money(order.amount), orderId: order.order_id }),
      }).catch(() => {});
    }
    return { token, cashDue: true, amount: money(order.amount), orderId: order.order_id };
  }

  /** Start a purchase. Free courses enroll straight away; paid ones go to shurjoPay. */
  async function startOrder(req, course, { name, phone, email = null, source, campaign = null, couponCode = '', payCash = false }) {
    if (await alreadyIn(course.id, phone)) {
      throw new HttpError(409, 'এই নম্বরে আগেই এই কোর্সে ভর্তি আছে। লার্নিং পোর্টালে (/learn/) মোবাইল নম্বর ও PIN দিয়ে লগইন করুন।');
    }
    const quote = await priceQuote(pool, course, { campaign, couponCode });
    if (quote.couponError && cleanCouponCode(couponCode)) throw new HttpError(400, quote.couponError);
    const price = quote.final;
    // Paying cash at the centre: a request that an admin confirms when the money is received
    if (payCash && price > 0) return startCashRequest(course, { name, phone, email, source, campaign, quote });
    if (price > 0 && !isShurjoPayConfigured()) throw new HttpError(503, 'অনলাইন পেমেন্ট এই মুহূর্তে বন্ধ আছে। সেন্টারে এসে ভর্তি হোন অথবা 01835350647 নম্বরে কল করুন।');
    const token = crypto.randomBytes(24).toString('base64url');
    const { rows } = await pool.query(
      `INSERT INTO lms_orders (order_id, course_id, name, phone, batch, amount, channel, source, return_token,
                              list_price, discount, campaign_id, coupon_id, coupon_code, email)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15) RETURNING *`,
      [
        `CO${course.id}T${Date.now().toString(36)}${crypto.randomBytes(2).toString('hex')}`.toUpperCase(),
        course.id, name, phone, course.batch_code, price, price > 0 ? 'online' : 'free', source, token,
        quote.listPrice, quote.discount, campaign?.id ?? null, quote.coupon?.id ?? null, quote.coupon?.code ?? null, email,
      ]
    );
    const order = rows[0];
    if (price === 0) {
      await completeOrder(pool, order.id);
      return { token, free: true };
    }
    try {
      const { checkoutUrl, spOrderId } = await createPayment({
        orderId: order.order_id,
        amount: price,
        returnUrl: `${returnBaseUrl(req)}/api/courses/payment/return`,
        cancelUrl: `${returnBaseUrl(req)}/api/courses/payment/return`,
        customer: { name, phone, address: 'Dhaka' },
        clientIp: req.ip,
      });
      await pool.query('UPDATE lms_orders SET sp_order_id = $2 WHERE id = $1', [order.id, spOrderId]);
      return { token, checkoutUrl, amount: price };
    } catch (error) {
      console.error('Could not start shurjoPay payment (course order):', error.message);
      await pool.query(`UPDATE lms_orders SET status = 'failed', sp_message = $2 WHERE id = $1`, [order.id, String(error.message).slice(0, 255)]);
      throw new HttpError(502, 'পেমেন্ট শুরু করা যায়নি। একটু পর আবার চেষ্টা করুন অথবা 01835350647 নম্বরে কল করুন।');
    }
  }

  // ----- public website -----

  app.get('/api/courses', readLimiter, wrap(async (req, res) => {
    res.json({ courses: (await saleCourses()).rows.map(publicSaleCourse), onlinePayment: isShurjoPayConfigured() });
  }));

  // One course on sale, for its public page: the day-by-day outline and today's price
  app.get('/api/courses/:slug', readLimiter, wrap(async (req, res) => {
    const course = await saleCourse(req.params.slug);
    const { rows } = await pool.query('SELECT day_no, title_bn, title_en FROM lms_modules WHERE course_id = $1 ORDER BY day_no', [course.id]);
    res.json({
      course: { ...publicSaleCourse(course), outline: rows.map((m) => ({ day: m.day_no, titleBn: m.title_bn, title: m.title_en })) },
      quote: publicQuote(await priceQuote(pool, course, {})),
      onlinePayment: isShurjoPayConfigured(),
    });
  }));

  const buyer = (body) => {
    const cleanName = String(body?.name ?? '').replace(/\s+/g, ' ').trim();
    const cleanPhone = normalizePhone(String(body?.phone ?? ''));
    if (cleanName.length < 2 || cleanName.length > 100) throw new HttpError(400, 'সঠিক নাম লিখুন।');
    if (!cleanPhone) throw new HttpError(400, 'সঠিক মোবাইল নম্বর লিখুন (যেমন 01XXXXXXXXX)।');
    // Optional: where the confirmation and login details are sent
    const rawEmail = String(body?.email ?? '').trim();
    const cleanMail = rawEmail ? cleanEmail(rawEmail) : null;
    if (rawEmail && !cleanMail) throw new HttpError(400, 'সঠিক ইমেইল ঠিকানা লিখুন, অথবা ঘরটি খালি রাখুন।');
    return { name: cleanName, phone: cleanPhone, email: cleanMail };
  };

  // Price with a coupon applied (nothing is saved)
  app.post('/api/courses/:slug/quote', readLimiter, wrap(async (req, res) => {
    const course = await saleCourse(req.params.slug);
    res.json(publicQuote(await priceQuote(pool, course, { couponCode: req.body?.coupon })));
  }));

  app.post('/api/courses/:slug/buy', buyLimiter, wrap(async (req, res) => {
    if (req.body?.website) return res.status(201).json({ token: 'x', free: true }); // honeypot
    const who = buyer(req.body);
    const course = await saleCourse(req.params.slug);
    res.status(201).json(await startOrder(req, course, { ...who, source: 'web', couponCode: req.body?.coupon, payCash: req.body?.payCash === true }));
  }));

  // ----- campaign landing pages (the page itself is served by campaigns.js) -----

  async function campaignForSale(slug) {
    const { rows } = await pool.query('SELECT * FROM lms_campaigns WHERE slug = $1', [String(slug || '').slice(0, 60)]);
    const campaign = rows[0];
    if (!campaignOpen(campaign)) throw new HttpError(404, 'এই অফারটি এখন চালু নেই।');
    const course = (await pool.query(CAMPAIGN_COURSE_SELECT, [campaign.course_id])).rows[0];
    if (!course || course.source === 'builtin') throw new HttpError(404, 'এই অফারটি এখন চালু নেই।');
    if (course.status !== 'published' || !course.batch_code) throw new HttpError(409, 'এই কোর্সে এখন ভর্তি চলছে না। 01835350647 নম্বরে কল করুন।');
    return { campaign, course };
  }

  app.post('/api/campaigns/:slug/quote', readLimiter, wrap(async (req, res) => {
    const { campaign, course } = await campaignForSale(req.params.slug);
    res.json(publicQuote(await priceQuote(pool, course, { campaign, couponCode: req.body?.coupon })));
  }));

  app.post('/api/campaigns/:slug/buy', buyLimiter, wrap(async (req, res) => {
    if (req.body?.website) return res.status(201).json({ token: 'x', free: true }); // honeypot
    const who = buyer(req.body);
    const { campaign, course } = await campaignForSale(req.params.slug);
    // Bought from the Offers page: come back there after paying
    const source = req.body?.from === 'offers' ? 'offers' : 'web';
    res.status(201).json(await startOrder(req, course, { ...who, source, campaign, couponCode: req.body?.coupon, payCash: req.body?.payCash === true }));
  }));

  // shurjoPay sends the buyer back here (return and cancel) with ?order_id=<sp_order_id>
  app.get('/api/courses/payment/return', readLimiter, async (req, res) => {
    const spOrderId = typeof req.query.order_id === 'string' ? req.query.order_id.trim().slice(0, 60) : '';
    const fallback = `${siteUrl(req)}/#enroll?payment=failed`;
    try {
      const { rows } = await pool.query('SELECT * FROM lms_orders WHERE sp_order_id = $1', [spOrderId]);
      const order = rows[0];
      if (!spOrderId || !order) return res.redirect(303, fallback);
      await settleOrder(pool, order).catch((e) => console.error('Course payment verify failed:', e.message));
      const camp = order.campaign_id ? (await pool.query('SELECT slug FROM lms_campaigns WHERE id = $1', [order.campaign_id])).rows[0] : null;
      const target = order.source === 'portal'
        ? `${siteUrl(req)}/learn/#/shop?order=`
        : order.source === 'offers' ? `${siteUrl(req)}/#offers?order=`
        : camp ? `${siteUrl(req)}/#c/${encodeURIComponent(camp.slug)}?order=` : `${siteUrl(req)}/#enroll?order=`;
      res.redirect(303, `${target}${encodeURIComponent(order.return_token)}`);
    } catch (error) {
      console.error('Course payment return failed:', error);
      res.redirect(303, fallback);
    }
  });

  // Result page data. A brand-new student's PIN is made here and shown only once.
  app.get('/api/courses/orders/:token', readLimiter, wrap(async (req, res) => {
    const token = String(req.params.token || '');
    if (!/^[\w-]{20,64}$/.test(token)) throw new HttpError(404, 'অর্ডার পাওয়া যায়নি।');
    let { rows } = await pool.query(
      `SELECT o.*, c.title, c.title_bn FROM lms_orders o JOIN lms_courses c ON c.id = o.course_id WHERE o.return_token = $1`,
      [token]
    );
    let order = rows[0];
    if (!order || Date.now() - new Date(order.created_at).getTime() > 7 * 86400e3) throw new HttpError(404, 'অর্ডার পাওয়া যায়নি।');
    if (order.status === 'initiated') {
      await settleOrder(pool, order).catch(() => {});
      ({ rows } = await pool.query(`SELECT o.*, c.title, c.title_bn FROM lms_orders o JOIN lms_courses c ON c.id = o.course_id WHERE o.id = $1`, [order.id]));
      order = rows[0];
    }
    const out = {
      status: order.status,
      course: { title: order.title, titleBn: order.title_bn },
      amount: money(order.amount),
      batch: order.batch,
      phone: `${order.phone.slice(0, 3)}****${order.phone.slice(-4)}`,
      orderId: order.order_id,
    };
    if (order.status === 'paid') {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const o = (await client.query('SELECT pin_issued FROM lms_orders WHERE id = $1 FOR UPDATE', [order.id])).rows[0];
        const st = (await client.query('SELECT * FROM lms_students WHERE phone = $1 FOR UPDATE', [order.phone])).rows[0];
        // pin: shown now (new login) · existing: they already had a login before this order ·
        // shownBefore: this page was opened before (the PIN is never shown twice)
        out.login = { phone: order.phone, pin: null, existing: false, shownBefore: o.pin_issued, emailedTo: order.pin_emailed && order.email ? maskEmail(order.email) : null };
        if (st && !st.pin_hash && !o.pin_issued) {
          const pin = generatePin();
          await client.query('UPDATE lms_students SET pin_hash = $2, updated_at = NOW() WHERE id = $1', [st.id, await hashSecret(pin)]);
          out.login.pin = pin;
        } else if (!o.pin_issued) {
          out.login.existing = true;
        }
        await client.query('UPDATE lms_orders SET pin_issued = TRUE WHERE id = $1', [order.id]);
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    }
    res.json(out);
  }));

  // ----- student portal -----

  // Every published course (drafts stay hidden): buyable ones can be bought here, the free course
  // links to its registration page, the rest show that online admission is closed for now
  app.get('/api/lms/shop', requireStudent, wrap(async (req, res) => {
    const [all, sale, mine] = await Promise.all([
      pool.query(
        `SELECT c.*, b.code AS batch_code, to_char(b.start_date, 'YYYY-MM-DD') AS batch_start, COALESCE(b.admission_open, FALSE) AS admission_open,
                (SELECT COUNT(*)::int FROM lms_modules m WHERE m.course_id = c.id) AS days
           FROM lms_courses c LEFT JOIN fc_batches b ON b.course_id = c.id AND b.is_current
          WHERE c.status = 'published'
          ORDER BY (c.source = 'builtin'), c.title`
      ),
      saleCourses(),
      pool.query(`SELECT course_id FROM lms_enrollments WHERE student_id = $1 AND status <> 'withdrawn'`, [req.student.id]),
    ]);
    const owned = new Set(mine.rows.map((r) => r.course_id));
    const buyable = new Set(sale.rows.map((r) => r.id));
    const cashDue = new Map(
      (await pool.query(`SELECT course_id, amount, order_id FROM lms_orders WHERE phone = $1 AND status = 'cash_due'`, [req.student.phone])).rows.map((r) => [r.course_id, { amount: money(r.amount), orderId: r.order_id }])
    );
    const courses = all.rows.map((c) => ({
      ...publicSaleCourse(c),
      enrolled: owned.has(c.id),
      cashDue: owned.has(c.id) ? null : cashDue.get(c.id) ?? null,
      // buy: on sale now · free-course: the free computer course (own registration page) · closed: no online admission now
      availability: buyable.has(c.id) ? 'buy' : c.source === 'builtin' ? (c.admission_open ? 'free-course' : 'closed') : 'closed',
    }));
    // Buyable first, then the free course, then the rest
    const order = { buy: 0, 'free-course': 1, closed: 2 };
    courses.sort((a, b) => order[a.availability] - order[b.availability]);
    res.json({ onlinePayment: isShurjoPayConfigured(), courses });
  }));

  app.post('/api/lms/shop/:slug/quote', requireStudent, requireLmsHeader, readLimiter, wrap(async (req, res) => {
    const course = await saleCourse(req.params.slug);
    res.json(publicQuote(await priceQuote(pool, course, { couponCode: req.body?.coupon })));
  }));

  app.post('/api/lms/shop/:slug/buy', requireStudent, requireLmsHeader, buyLimiter, wrap(async (req, res) => {
    const course = await saleCourse(req.params.slug);
    res.status(201).json(await startOrder(req, course, { name: req.student.name, phone: req.student.phone, email: req.student.email ?? null, source: 'portal', couponCode: req.body?.coupon, payCash: req.body?.payCash === true }));
  }));

  // ----- staff -----

  const publicOrder = (o) => ({
    id: o.id, orderId: o.order_id, name: o.name, phone: o.phone, batch: o.batch, amount: money(o.amount), channel: o.channel,
    source: o.source, status: o.status, method: o.method, bankTrxId: o.bank_trx_id, message: o.sp_message,
    enrollmentId: o.enrollment_id, recordedBy: o.recorded_by, createdAt: o.created_at, verifiedAt: o.verified_at,
    listPrice: o.list_price === null ? null : money(o.list_price), discount: money(o.discount ?? 0), couponCode: o.coupon_code, campaign: o.campaign_slug ?? null,
  });

  app.get('/api/lms/admin/courses/:id/orders', staffLimiter, requireTrainer, scopeGuard, wrap(async (req, res) => {
    const id = Number(req.params.id);
    const [orders, totals] = await Promise.all([
      pool.query(
        `SELECT o.*, cp.slug AS campaign_slug FROM lms_orders o LEFT JOIN lms_campaigns cp ON cp.id = o.campaign_id
          WHERE o.course_id = $1 ORDER BY o.created_at DESC LIMIT 500`,
        [id]
      ),
      pool.query(
        `SELECT COUNT(*) FILTER (WHERE status = 'paid')::int AS paid, COALESCE(SUM(amount) FILTER (WHERE status = 'paid'), 0)::float AS revenue,
                COUNT(*) FILTER (WHERE status = 'initiated')::int AS pending FROM lms_orders WHERE course_id = $1`,
        [id]
      ),
    ]);
    const isAdmin = req.staff?.role === 'admin';
    res.json({
      totals: isAdmin ? totals.rows[0] : { paid: totals.rows[0].paid, pending: totals.rows[0].pending },
      orders: orders.rows.map((o) => (isAdmin ? publicOrder(o) : { ...publicOrder(o), amount: null, listPrice: null, discount: null })),
      onlinePayment: isShurjoPayConfigured(),
    });
  }));

  // Cash received at the centre for an unpaid order (a cash request, or an online payment that did not
  // go through): mark it paid and enroll the student. Login details are emailed when there is an email.
  app.post('/api/lms/admin/orders/:id/confirm-cash', staffLimiter, requirePayments, wrap(async (req, res) => {
    const { rows } = await pool.query('SELECT * FROM lms_orders WHERE id = $1', [Number(req.params.id)]);
    const order = rows[0];
    if (!order) throw new HttpError(404, 'Order not found');
    if (order.status === 'paid') throw new HttpError(409, 'This order is already paid.');
    const amount = req.body?.amount === undefined || req.body.amount === '' ? Number(order.amount) : Number(req.body.amount);
    if (!Number.isFinite(amount) || amount <= 0 || amount > 100000) throw new HttpError(400, 'Cash received must be more than ৳0.');
    if (await alreadyIn(order.course_id, order.phone)) throw new HttpError(409, `${order.name} (${order.phone}) is already in this course.`);
    // An online attempt switches to cash; settleOrder only checks online orders, so a late shurjoPay answer cannot change it
    await pool.query(
      `UPDATE lms_orders SET channel = 'cash', amount = $2, recorded_by = $3 WHERE id = $1 AND status <> 'paid'`,
      [order.id, money(amount), req.staff?.name ?? null]
    );
    const enrollmentId = await completeOrder(pool, order.id, { method: 'Cash at centre', spMessage: order.sp_order_id ? `Online attempt ${order.sp_order_id} replaced by cash` : null });
    // A brand-new login that got no PIN by email: make it now for staff to hand over (shown once)
    let pin = null;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const st = (await client.query('SELECT id, pin_hash FROM lms_students WHERE phone = $1 FOR UPDATE', [order.phone])).rows[0];
      const o = (await client.query('SELECT pin_issued FROM lms_orders WHERE id = $1 FOR UPDATE', [order.id])).rows[0];
      if (st && !st.pin_hash && !o.pin_issued) {
        pin = generatePin();
        await client.query('UPDATE lms_students SET pin_hash = $2, updated_at = NOW() WHERE id = $1', [st.id, await hashSecret(pin)]);
        await client.query('UPDATE lms_orders SET pin_issued = TRUE WHERE id = $1', [order.id]);
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
    const done = (await pool.query('SELECT o.mail_sent_at, o.email, o.pin_emailed, st.id AS student_id FROM lms_orders o LEFT JOIN lms_students st ON st.phone = o.phone WHERE o.id = $1', [order.id])).rows[0];
    res.json({
      enrollmentId,
      studentId: done.student_id,
      name: order.name,
      phone: order.phone,
      emailed: Boolean(done.mail_sent_at),
      emailedTo: done.mail_sent_at && done.email ? maskEmail(done.email) : null,
      pinEmailed: done.pin_emailed,
      pin,
    });
  }));

  app.post('/api/lms/admin/orders/:id/cancel-cash', staffLimiter, requirePayments, wrap(async (req, res) => {
    const { rowCount } = await pool.query(`UPDATE lms_orders SET status = 'cancelled', sp_message = $2 WHERE id = $1 AND status = 'cash_due'`, [Number(req.params.id), `Cash request cancelled by ${req.staff?.name ?? 'staff'}`]);
    if (!rowCount) throw new HttpError(409, 'Only a request that is waiting for cash can be cancelled.');
    res.json({ status: 'cancelled' });
  }));

  // Ask shurjoPay again (e.g. the buyer closed the page before coming back)
  app.post('/api/lms/admin/orders/:id/reverify', staffLimiter, requirePayments, wrap(async (req, res) => {
    const { rows } = await pool.query('SELECT * FROM lms_orders WHERE id = $1', [Number(req.params.id)]);
    if (!rows[0]) throw new HttpError(404, 'Order not found');
    const status = await settleOrder(pool, rows[0]);
    res.json({ status });
  }));
}

/** Record a cash payment taken at the centre (used when staff add a student). Returns the order. */
export async function recordCashOrder(client, { courseId, name, phone, batch, amount, recordedBy, enrollmentId }) {
  const { rows } = await client.query(
    `INSERT INTO lms_orders (order_id, course_id, name, phone, batch, amount, channel, source, status, enrollment_id, recorded_by, verified_at)
          VALUES ($1, $2, $3, $4, $5, $6, 'cash', 'staff', 'paid', $7, $8, NOW()) RETURNING *`,
    [`CA${courseId}T${Date.now().toString(36)}${crypto.randomBytes(2).toString('hex')}`.toUpperCase(), courseId, name, phone, batch, money(amount), enrollmentId, recordedBy]
  );
  return rows[0];
}
