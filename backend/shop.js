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

export function registerShopRoutes(app, { pool, requireStudent, requireLmsHeader, requireAdmin, requireTrainer }) {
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

  /** Start a purchase. Free courses enroll straight away; paid ones go to shurjoPay. */
  async function startOrder(req, course, { name, phone, source }) {
    if (await alreadyIn(course.id, phone)) {
      throw new HttpError(409, 'এই নম্বরে আগেই এই কোর্সে ভর্তি আছে। লার্নিং পোর্টালে (/learn/) মোবাইল নম্বর ও PIN দিয়ে লগইন করুন।');
    }
    const price = money(course.price);
    if (price > 0 && !isShurjoPayConfigured()) throw new HttpError(503, 'অনলাইন পেমেন্ট এই মুহূর্তে বন্ধ আছে। সেন্টারে এসে ভর্তি হোন অথবা 01835350647 নম্বরে কল করুন।');
    const token = crypto.randomBytes(24).toString('base64url');
    const { rows } = await pool.query(
      `INSERT INTO lms_orders (order_id, course_id, name, phone, batch, amount, channel, source, return_token)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
      [
        `CO${course.id}T${Date.now().toString(36)}${crypto.randomBytes(2).toString('hex')}`.toUpperCase(),
        course.id, name, phone, course.batch_code, price, price > 0 ? 'online' : 'free', source, token,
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

  app.post('/api/courses/:slug/buy', buyLimiter, wrap(async (req, res) => {
    const { name, phone, website } = req.body ?? {};
    if (website) return res.status(201).json({ token: 'x', free: true }); // honeypot
    const cleanName = String(name ?? '').replace(/\s+/g, ' ').trim();
    const cleanPhone = normalizePhone(String(phone ?? ''));
    if (cleanName.length < 2 || cleanName.length > 100) throw new HttpError(400, 'সঠিক নাম লিখুন।');
    if (!cleanPhone) throw new HttpError(400, 'সঠিক মোবাইল নম্বর লিখুন (যেমন 01XXXXXXXXX)।');
    const course = await saleCourse(req.params.slug);
    res.status(201).json(await startOrder(req, course, { name: cleanName, phone: cleanPhone, source: 'web' }));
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
      const target = order.source === 'portal' ? `${siteUrl(req)}/learn/#/shop?order=` : `${siteUrl(req)}/#enroll?order=`;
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
    };
    if (order.status === 'paid') {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const o = (await client.query('SELECT pin_issued FROM lms_orders WHERE id = $1 FOR UPDATE', [order.id])).rows[0];
        const st = (await client.query('SELECT * FROM lms_students WHERE phone = $1 FOR UPDATE', [order.phone])).rows[0];
        // pin: shown now (new login) · existing: they already had a login before this order ·
        // shownBefore: this page was opened before (the PIN is never shown twice)
        out.login = { phone: order.phone, pin: null, existing: false, shownBefore: o.pin_issued };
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

  app.get('/api/lms/shop', requireStudent, wrap(async (req, res) => {
    const [courses, mine] = await Promise.all([
      saleCourses(),
      pool.query(`SELECT course_id FROM lms_enrollments WHERE student_id = $1 AND status <> 'withdrawn'`, [req.student.id]),
    ]);
    const owned = new Set(mine.rows.map((r) => r.course_id));
    res.json({
      onlinePayment: isShurjoPayConfigured(),
      courses: courses.rows.map((c) => ({ ...publicSaleCourse(c), enrolled: owned.has(c.id) })),
    });
  }));

  app.post('/api/lms/shop/:slug/buy', requireStudent, requireLmsHeader, buyLimiter, wrap(async (req, res) => {
    const course = await saleCourse(req.params.slug);
    res.status(201).json(await startOrder(req, course, { name: req.student.name, phone: req.student.phone, source: 'portal' }));
  }));

  // ----- staff -----

  const publicOrder = (o) => ({
    id: o.id, orderId: o.order_id, name: o.name, phone: o.phone, batch: o.batch, amount: money(o.amount), channel: o.channel,
    source: o.source, status: o.status, method: o.method, bankTrxId: o.bank_trx_id, message: o.sp_message,
    enrollmentId: o.enrollment_id, recordedBy: o.recorded_by, createdAt: o.created_at, verifiedAt: o.verified_at,
  });

  app.get('/api/lms/admin/courses/:id/orders', staffLimiter, requireTrainer, wrap(async (req, res) => {
    const id = Number(req.params.id);
    const [orders, totals] = await Promise.all([
      pool.query('SELECT * FROM lms_orders WHERE course_id = $1 ORDER BY created_at DESC LIMIT 500', [id]),
      pool.query(
        `SELECT COUNT(*) FILTER (WHERE status = 'paid')::int AS paid, COALESCE(SUM(amount) FILTER (WHERE status = 'paid'), 0)::float AS revenue,
                COUNT(*) FILTER (WHERE status = 'initiated')::int AS pending FROM lms_orders WHERE course_id = $1`,
        [id]
      ),
    ]);
    const isAdmin = req.staff?.role === 'admin';
    res.json({
      totals: isAdmin ? totals.rows[0] : { paid: totals.rows[0].paid, pending: totals.rows[0].pending },
      orders: orders.rows.map((o) => (isAdmin ? publicOrder(o) : { ...publicOrder(o), amount: null })),
      onlinePayment: isShurjoPayConfigured(),
    });
  }));

  // Ask shurjoPay again (e.g. the buyer closed the page before coming back)
  app.post('/api/lms/admin/orders/:id/reverify', staffLimiter, requireAdmin, wrap(async (req, res) => {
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
