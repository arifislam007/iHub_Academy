// Admin completion: all-students list and profile, overview numbers, reports, and site details settings.

import rateLimit from 'express-rate-limit';
import { HttpError } from './authUtil.js';
import { normalizePhone } from './freeCourse.js';
import { cleanEmail } from './mailer.js';
import { studentPayments } from './payments.js';
import { studentAttendance } from './attendance.js';
import path from 'node:path';
import { UPLOAD_ROOT } from './lms.js';

// ---------- site details (public website + portal) ----------

/** Today's values: used until an admin changes them, so nothing changes on its own. */
export const SITE_DEFAULTS = {
  helpline: '01835350647',
  whatsapp: '', // international form, e.g. 8801XXXXXXXXX; empty = the floating button calls the helpline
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

const FIELD_MAX = { helpline: 20, whatsapp: 15, email: 254, address: 200, addressShort: 200, addressBn: 200, officeHours: 100, mapUrl: 500, facebook: 300, instagram: 300, youtube: 300, linkedin: 300, brochureUrl: 300 };

export async function siteSettings(pool) {
  const { rows } = await pool.query(`SELECT value, updated_by, updated_at FROM app_settings WHERE key = 'site'`).catch(() => ({ rows: [] }));
  return { ...SITE_DEFAULTS, ...(rows[0]?.value ?? {}), updatedBy: rows[0]?.updated_by ?? null, updatedAt: rows[0]?.updated_at ?? null };
}

function readSite(body) {
  const out = {};
  for (const [k, max] of Object.entries(FIELD_MAX)) {
    const v = String(body?.[k] ?? '').trim().slice(0, max);
    out[k] = v;
  }
  if (!out.helpline) throw new HttpError(400, 'Enter the helpline number.');
  if (out.whatsapp && !/^880\d{10}$/.test(out.whatsapp.replace(/\D/g, ''))) throw new HttpError(400, 'WhatsApp number: use the international form, e.g. 8801XXXXXXXXX (or leave it empty).');
  out.whatsapp = out.whatsapp.replace(/\D/g, '');
  if (out.email && !cleanEmail(out.email)) throw new HttpError(400, 'Enter a valid email address.');
  for (const k of ['mapUrl', 'facebook', 'instagram', 'youtube', 'linkedin']) {
    if (out[k] && !/^https:\/\//i.test(out[k])) throw new HttpError(400, `${k}: the link must start with https://`);
  }
  if (out.brochureUrl && !/^(https:\/\/|\/)/i.test(out.brochureUrl)) throw new HttpError(400, 'Brochure: use a link starting with https:// or a site path like /file.pdf');
  return out;
}

const money = (v) => Math.round(Number(v) * 100) / 100;
const isDate = (d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d);

export function registerAdminRoutes(app, { pool, requireAdmin, requirePayments }) {
  const limiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 400, standardHeaders: 'draft-7', legacyHeaders: false, message: { error: 'Too many requests. Please try again later.' } });
  const admin = [limiter, requireAdmin];
  const payments = [limiter, requirePayments];
  const base = '/api/lms/admin';

  const wrap = (fn) => async (req, res) => {
    try {
      await fn(req, res);
    } catch (error) {
      if (error instanceof HttpError) return res.status(error.status).json({ error: error.message });
      console.error(`Admin ${req.method} ${req.path} failed:`, error);
      res.status(500).json({ error: 'Server error. Please try again.' });
    }
  };

  // ----- site details -----

  app.get('/api/site-settings', limiter, wrap(async (req, res) => {
    const { updatedBy, updatedAt, ...s } = await siteSettings(pool);
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.json({ settings: s });
  }));

  app.get(`${base}/site-settings`, ...admin, wrap(async (req, res) => {
    res.json({ settings: await siteSettings(pool), defaults: SITE_DEFAULTS });
  }));

  app.put(`${base}/site-settings`, ...admin, wrap(async (req, res) => {
    const value = readSite(req.body);
    await pool.query(
      `INSERT INTO app_settings (key, value, updated_by, updated_at) VALUES ('site', $1, $2, NOW())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
      [JSON.stringify(value), req.staff?.name ?? null]
    );
    res.json({ settings: await siteSettings(pool) });
  }));

  // ----- all students -----

  app.get(`${base}/students`, ...admin, wrap(async (req, res) => {
    const q = String(req.query.q ?? '').trim().slice(0, 100);
    const page = Math.max(0, Number(req.query.page) || 0);
    const params = [];
    let where = 'TRUE';
    if (q) {
      params.push(`%${q.replace(/[%_\\]/g, (m) => `\\${m}`)}%`);
      where = `(st.name ILIKE $1 OR st.phone ILIKE $1 OR st.email ILIKE $1)`;
    }
    params.push(50, page * 50);
    const { rows } = await pool.query(
      `SELECT st.id, st.name, st.phone, st.email, st.photo_file, st.created_at, st.signed_up_at, (st.pin_hash IS NOT NULL) AS has_pin,
              (SELECT MAX(last_seen_at) FROM lms_sessions s WHERE s.student_id = st.id) AS last_seen_at,
              (SELECT COALESCE(json_agg(json_build_object('title', c.title, 'batch', e.batch, 'status', e.status) ORDER BY e.created_at DESC), '[]'::json)
                 FROM lms_enrollments e JOIN lms_courses c ON c.id = e.course_id WHERE e.student_id = st.id) AS courses,
              COUNT(*) OVER () AS total
         FROM lms_students st WHERE ${where}
        ORDER BY st.created_at DESC LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params
    );
    res.json({
      total: rows[0] ? Number(rows[0].total) : 0,
      page,
      students: rows.map((r) => ({
        id: r.id, name: r.name, phone: r.phone, email: r.email, hasPhoto: Boolean(r.photo_file), hasPin: r.has_pin,
        createdAt: r.created_at, signedUp: Boolean(r.signed_up_at), lastSeenAt: r.last_seen_at, courses: r.courses,
      })),
    });
  }));

  app.get(`${base}/students/:id`, ...admin, wrap(async (req, res) => {
    const st = (await pool.query('SELECT * FROM lms_students WHERE id = $1', [Number(req.params.id)])).rows[0];
    if (!st) throw new HttpError(404, 'Student not found.');
    const [enrollments, pay, attendance, certs] = await Promise.all([
      pool.query(
        `SELECT e.id, e.batch, e.status, e.created_at, e.approved_at, e.withdrawn_at, c.id AS course_id, c.title, c.slug
           FROM lms_enrollments e JOIN lms_courses c ON c.id = e.course_id WHERE e.student_id = $1 ORDER BY e.created_at DESC`,
        [st.id]
      ),
      studentPayments(pool, st.phone),
      studentAttendance(pool, st.id).catch(() => []),
      pool.query(
        `SELECT fc.certificate_no, fc.issued_at, fc.revoked, c.title FROM fc_certificates fc
           JOIN lms_enrollments e ON e.id = fc.enrollment_id OR (fc.registration_id IS NOT NULL AND e.registration_id = fc.registration_id)
           JOIN lms_courses c ON c.id = e.course_id WHERE e.student_id = $1 ORDER BY fc.issued_at DESC`,
        [st.id]
      ),
    ]);
    const attBy = new Map(attendance.map((a) => [a.enrollmentId, a.summary]));
    res.json({
      student: {
        id: st.id, name: st.name, phone: st.phone, email: st.email,
        photoUrl: st.photo_file ? `/api/lms/admin/students/${st.id}/photo` : null,
        hasPin: Boolean(st.pin_hash), locked: st.locked_until && new Date(st.locked_until) > new Date(),
        createdAt: st.created_at, signedUpAt: st.signed_up_at,
      },
      enrollments: enrollments.rows.map((e) => ({ id: e.id, courseId: e.course_id, course: e.title, slug: e.slug, batch: e.batch, status: e.status, createdAt: e.created_at, approvedAt: e.approved_at, withdrawnAt: e.withdrawn_at, attendance: attBy.get(e.id) ?? null })),
      payments: pay,
      certificates: [...new Map(certs.rows.map((c) => [c.certificate_no, c])).values()].map((c) => ({ certificateNo: c.certificate_no, issuedAt: c.issued_at, revoked: c.revoked, course: c.title })),
    });
  }));

  // Edit name, email, mobile. A new mobile also moves the student's orders and free-course registrations,
  // which are matched by mobile number — all in one transaction.
  app.patch(`${base}/students/:id`, ...admin, wrap(async (req, res) => {
    const id = Number(req.params.id);
    const st = (await pool.query('SELECT * FROM lms_students WHERE id = $1', [id])).rows[0];
    if (!st) throw new HttpError(404, 'Student not found.');
    const name = String(req.body?.name ?? st.name).replace(/\s+/g, ' ').trim();
    if (name.length < 2 || name.length > 100) throw new HttpError(400, 'Enter the student’s name.');
    const rawEmail = req.body?.email === undefined ? st.email ?? '' : String(req.body.email ?? '').trim();
    const email = rawEmail ? cleanEmail(rawEmail) : null;
    if (rawEmail && !email) throw new HttpError(400, 'Enter a valid email address, or leave it empty.');
    const phone = req.body?.phone === undefined ? st.phone : normalizePhone(String(req.body.phone ?? ''));
    if (!phone) throw new HttpError(400, 'Enter a valid mobile number (01XXXXXXXXX).');
    const client = await pool.connect();
    const moved = { orders: 0, registrations: 0 };
    try {
      await client.query('BEGIN');
      if (email && (await client.query('SELECT 1 FROM lms_students WHERE lower(email) = $1 AND id <> $2', [email, id])).rows[0]) {
        throw new HttpError(409, 'Another student already uses this email.');
      }
      if (phone !== st.phone) {
        if ((await client.query('SELECT 1 FROM lms_students WHERE phone = $1 AND id <> $2', [phone, id])).rows[0]) {
          throw new HttpError(409, 'Another student already uses this mobile number.');
        }
        moved.orders = (await client.query('UPDATE lms_orders SET phone = $2 WHERE phone = $1', [st.phone, phone])).rowCount;
        try {
          moved.registrations = (await client.query('UPDATE fc_registrations SET phone = $2, updated_at = NOW() WHERE phone = $1', [st.phone, phone])).rowCount;
        } catch (error) {
          if (error.code === '23505') throw new HttpError(409, 'The new number already has a free-course registration in the same batch. Fix that registration first.');
          throw error;
        }
      }
      await client.query('UPDATE lms_students SET name = $2, email = $3, phone = $4, updated_at = NOW() WHERE id = $1', [id, name, email, phone]);
      // A corrected name also goes on the student's orders and free-course registrations (matched by mobile, like payments),
      // so lists and money receipts show it. Issued certificates keep the name printed on them.
      if (name !== st.name) {
        moved.renamedOrders = (await client.query('UPDATE lms_orders SET name = $2 WHERE phone = $1 AND name <> $2', [phone, name])).rowCount;
        moved.renamedRegistrations = (await client.query('UPDATE fc_registrations SET name = $2, updated_at = NOW() WHERE phone = $1 AND name <> $2', [phone, name])).rowCount;
        moved.certificatesKept = Number((await client.query(
          `SELECT count(*) AS n FROM fc_certificates c
            WHERE c.holder_name <> $3
              AND (c.enrollment_id IN (SELECT e.id FROM lms_enrollments e WHERE e.student_id = $1)
                   OR c.registration_id IN (SELECT r.id FROM fc_registrations r WHERE r.phone = $2))`,
          [id, phone, name]
        )).rows[0].n);
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
    res.json({ ok: true, moved });
  }));

  // Staff view of a student's photo
  app.get(`${base}/students/:id/photo`, ...admin, wrap(async (req, res) => {
    const file = (await pool.query('SELECT photo_file FROM lms_students WHERE id = $1', [Number(req.params.id)])).rows[0]?.photo_file;
    if (!file || !/^[\w-]+\.(jpg|png|webp)$/.test(file)) return res.status(404).end();
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.sendFile(path.join(UPLOAD_ROOT, 'students', file), (err) => {
      if (err && !res.headersSent) res.status(404).end();
    });
  }));

  // ----- overview numbers (dashboard, every course) -----

  app.get(`${base}/overview-stats`, ...payments, wrap(async (req, res) => {
    const [counts, revenue, monthly] = await Promise.all([
      pool.query(
        `SELECT (SELECT COUNT(*) FROM lms_students)::int AS students,
                (SELECT COUNT(*) FROM lms_enrollments WHERE status NOT IN ('withdrawn', 'suspended'))::int AS active_enrollments,
                (SELECT COUNT(*) FROM staff_users WHERE role = 'trainer' AND active)::int AS trainers,
                (SELECT COUNT(*) FROM lms_courses WHERE status = 'published')::int AS courses,
                (SELECT COUNT(*) FROM fc_batches WHERE is_current)::int AS current_batches,
                (SELECT COUNT(*) FROM fc_certificates WHERE NOT revoked)::int AS certificates`
      ),
      pool.query(
        `WITH paid AS (
           SELECT amount, COALESCE(verified_at, created_at) AS at FROM lms_orders WHERE status = 'paid' AND amount > 0
           UNION ALL SELECT amount, COALESCE(verified_at, created_at) FROM fc_payments WHERE status = 'paid')
         SELECT COALESCE(SUM(amount), 0)::float AS total,
                COALESCE(SUM(amount) FILTER (WHERE date_trunc('month', at AT TIME ZONE 'Asia/Dhaka') = date_trunc('month', NOW() AT TIME ZONE 'Asia/Dhaka')), 0)::float AS this_month,
                COALESCE(SUM(amount) FILTER (WHERE date_trunc('month', at AT TIME ZONE 'Asia/Dhaka') = date_trunc('month', NOW() AT TIME ZONE 'Asia/Dhaka') - INTERVAL '1 month'), 0)::float AS last_month
           FROM paid`
      ),
      pool.query(
        `WITH paid AS (
           SELECT amount, COALESCE(verified_at, created_at) AS at FROM lms_orders WHERE status = 'paid' AND amount > 0
           UNION ALL SELECT amount, COALESCE(verified_at, created_at) FROM fc_payments WHERE status = 'paid')
         SELECT to_char(m, 'YYYY-MM') AS month, COALESCE(SUM(p.amount), 0)::float AS amount
           FROM generate_series(date_trunc('month', NOW() AT TIME ZONE 'Asia/Dhaka') - INTERVAL '11 months', date_trunc('month', NOW() AT TIME ZONE 'Asia/Dhaka'), INTERVAL '1 month') m
           LEFT JOIN paid p ON date_trunc('month', p.at AT TIME ZONE 'Asia/Dhaka') = m
          GROUP BY m ORDER BY m`
      ),
    ]);
    res.json({ counts: counts.rows[0], revenue: revenue.rows[0], monthly: monthly.rows });
  }));

  // ----- reports -----

  app.get(`${base}/reports`, ...payments, wrap(async (req, res) => {
    const to = isDate(req.query.to) ? req.query.to : new Date(Date.now() + 6 * 3600e3).toISOString().slice(0, 10);
    const from = isDate(req.query.from) ? req.query.from : `${to.slice(0, 4)}-01-01`;
    const range = [from, to];
    const [byCourse, byMonth, byChannel, enrollments, attendance, trainers] = await Promise.all([
      pool.query(
        `WITH paid AS (
           SELECT o.amount, o.channel, c.title AS course, (COALESCE(o.verified_at, o.created_at) AT TIME ZONE 'Asia/Dhaka')::date AS d
             FROM lms_orders o JOIN lms_courses c ON c.id = o.course_id WHERE o.status = 'paid'
           UNION ALL
           SELECT p.amount, p.channel, 'Free computer course (fees)', (COALESCE(p.verified_at, p.created_at) AT TIME ZONE 'Asia/Dhaka')::date FROM fc_payments p WHERE p.status = 'paid')
         SELECT course, COUNT(*)::int AS payments, COALESCE(SUM(amount), 0)::float AS amount FROM paid
          WHERE d BETWEEN $1 AND $2 GROUP BY course ORDER BY amount DESC`,
        range
      ),
      pool.query(
        `WITH paid AS (
           SELECT amount, (COALESCE(verified_at, created_at) AT TIME ZONE 'Asia/Dhaka')::date AS d FROM lms_orders WHERE status = 'paid'
           UNION ALL SELECT amount, (COALESCE(verified_at, created_at) AT TIME ZONE 'Asia/Dhaka')::date FROM fc_payments WHERE status = 'paid')
         SELECT to_char(d, 'YYYY-MM') AS month, COUNT(*)::int AS payments, COALESCE(SUM(amount), 0)::float AS amount FROM paid
          WHERE d BETWEEN $1 AND $2 GROUP BY 1 ORDER BY 1`,
        range
      ),
      pool.query(
        `WITH paid AS (
           SELECT amount, channel, (COALESCE(verified_at, created_at) AT TIME ZONE 'Asia/Dhaka')::date AS d FROM lms_orders WHERE status = 'paid'
           UNION ALL SELECT amount, channel, (COALESCE(verified_at, created_at) AT TIME ZONE 'Asia/Dhaka')::date FROM fc_payments WHERE status = 'paid')
         SELECT channel, COUNT(*)::int AS payments, COALESCE(SUM(amount), 0)::float AS amount FROM paid WHERE d BETWEEN $1 AND $2 GROUP BY channel ORDER BY amount DESC`,
        range
      ),
      pool.query(
        `SELECT c.title AS course, COUNT(*)::int AS enrolled,
                COUNT(*) FILTER (WHERE e.status = 'withdrawn')::int AS withdrawn, COUNT(*) FILTER (WHERE e.approved_at IS NOT NULL)::int AS completed
           FROM lms_enrollments e JOIN lms_courses c ON c.id = e.course_id
          WHERE (e.created_at AT TIME ZONE 'Asia/Dhaka')::date BETWEEN $1 AND $2 GROUP BY c.title ORDER BY enrolled DESC`,
        range
      ),
      pool.query(
        `SELECT c.title AS course, e.batch, COUNT(*)::int AS marks,
                COUNT(*) FILTER (WHERE a.status IN ('present', 'late'))::int AS attended,
                COUNT(*) FILTER (WHERE a.status = 'absent')::int AS absent, COUNT(DISTINCT a.class_date)::int AS days
           FROM lms_attendance a JOIN lms_enrollments e ON e.id = a.enrollment_id JOIN lms_courses c ON c.id = e.course_id
          WHERE a.class_date BETWEEN $1 AND $2 GROUP BY c.title, e.batch ORDER BY c.title, e.batch`,
        range
      ),
      pool.query(
        `SELECT COALESCE(u.name, 'No trainer set') AS trainer, COUNT(*)::int AS classes,
                COUNT(*) FILTER (WHERE s.cancelled)::int AS cancelled,
                ROUND(COALESCE(SUM(EXTRACT(EPOCH FROM (s.ends_at - s.starts_at))) FILTER (WHERE NOT s.cancelled), 0) / 3600.0, 1)::float AS hours
           FROM class_sessions s LEFT JOIN staff_users u ON u.id = s.trainer_id
          WHERE (s.starts_at AT TIME ZONE 'Asia/Dhaka')::date BETWEEN $1 AND $2 GROUP BY 1 ORDER BY classes DESC`,
        range
      ),
    ]);
    const total = byCourse.rows.reduce((s, r) => s + r.amount, 0);
    res.json({
      from,
      to,
      money: { total: money(total), byCourse: byCourse.rows, byMonth: byMonth.rows, byChannel: byChannel.rows },
      enrollments: enrollments.rows,
      attendance: attendance.rows.map((r) => ({ ...r, percent: r.attended + r.absent ? Math.round((r.attended / (r.attended + r.absent)) * 100) : null })),
      trainers: trainers.rows,
    });
  }));
}
