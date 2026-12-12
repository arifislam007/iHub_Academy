// One list of every sign-up, from every course and batch, for the staff Registrations page:
// free-course registrations (fc_registrations), course purchases (lms_orders: online, portal,
// Offers page, campaigns, free, cash) and students added by staff without a payment.
// Filters: course, batch, date range (Bangladesh dates) and status. Admins only.
import rateLimit from 'express-rate-limit';
import { regNo } from './freeCourse.js';
import { HttpError } from './authUtil.js';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_ROWS = 3000;
const BD = (col) => `((${col}) AT TIME ZONE 'Asia/Dhaka')::date`;

export function registerRegistrationRoutes(app, { pool, requireAdmin }) {
  const limiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 600, standardHeaders: 'draft-7', legacyHeaders: false });

  app.get('/api/lms/admin/registrations', limiter, requireAdmin, async (req, res) => {
    try {
      const q = req.query;
      const courseId = q.course && q.course !== 'all' ? Number(q.course) : null;
      if (courseId !== null && !Number.isInteger(courseId)) throw new HttpError(400, 'Bad course');
      const batch = typeof q.batch === 'string' && q.batch !== 'all' && /^[\w-]{1,20}$/.test(q.batch) ? q.batch : null;
      const from = DATE_RE.test(q.from || '') ? q.from : null;
      const to = DATE_RE.test(q.to || '') ? q.to : null;

      const { rows: courses } = await pool.query(
        `SELECT id, slug, title, source FROM lms_courses ORDER BY (source = 'builtin') DESC, title`
      );
      const free = courses.find((c) => c.source === 'builtin');
      const wantFree = courseId === null || courseId === free?.id;
      const wantOthers = courseId === null || courseId !== free?.id;

      // Free computer course registrations (with their fc_payments)
      const freeRows = wantFree
        ? (await pool.query(
            `SELECT r.id, r.name, r.phone, r.location, r.batch, r.created_at, r.admission_paid, r.certificate_paid, r.wants_certificate,
                    COALESCE(SUM(p.amount) FILTER (WHERE p.status = 'paid'), 0)::float AS amount_paid,
                    COUNT(p.id) FILTER (WHERE p.status = 'initiated')::int AS pending_payments,
                    c.certificate_no, c.revoked AS certificate_revoked,
                    (SELECT e.id FROM lms_enrollments e WHERE e.registration_id = r.id LIMIT 1) AS enrollment_id
               FROM fc_registrations r
               LEFT JOIN fc_payments p ON p.registration_id = r.id
               LEFT JOIN fc_certificates c ON c.registration_id = r.id
              WHERE ($1::text IS NULL OR r.batch = $1)
                AND ($2::date IS NULL OR ${BD('r.created_at')} >= $2) AND ($3::date IS NULL OR ${BD('r.created_at')} <= $3)
              GROUP BY r.id, c.id ORDER BY r.created_at DESC LIMIT ${MAX_ROWS}`,
            [batch, from, to]
          )).rows
        : [];

      // Other courses: every purchase attempt …
      const orderRows = wantOthers
        ? (await pool.query(
            `SELECT o.*, c.title AS course_title, cp.slug AS campaign_slug, fc.certificate_no, fc.revoked AS certificate_revoked
               FROM lms_orders o JOIN lms_courses c ON c.id = o.course_id
               LEFT JOIN lms_campaigns cp ON cp.id = o.campaign_id
               LEFT JOIN fc_certificates fc ON fc.enrollment_id = o.enrollment_id
              WHERE ($1::int IS NULL OR o.course_id = $1) AND ($2::text IS NULL OR o.batch = $2)
                AND ($3::date IS NULL OR ${BD('o.created_at')} >= $3) AND ($4::date IS NULL OR ${BD('o.created_at')} <= $4)
              ORDER BY o.created_at DESC LIMIT ${MAX_ROWS}`,
            [courseId, batch, from, to]
          )).rows
        : [];

      // … and students added by staff without any payment record
      const staffRows = wantOthers
        ? (await pool.query(
            `SELECT e.id, e.batch, e.status, e.created_at, e.course_id, c.title AS course_title, st.name, st.phone,
                    fc.certificate_no, fc.revoked AS certificate_revoked
               FROM lms_enrollments e JOIN lms_students st ON st.id = e.student_id JOIN lms_courses c ON c.id = e.course_id
               LEFT JOIN fc_certificates fc ON fc.enrollment_id = e.id
              WHERE c.source <> 'builtin' AND e.registration_id IS NULL
                AND NOT EXISTS (SELECT 1 FROM lms_orders o WHERE o.enrollment_id = e.id)
                AND ($1::int IS NULL OR e.course_id = $1) AND ($2::text IS NULL OR e.batch = $2)
                AND ($3::date IS NULL OR ${BD('e.created_at')} >= $3) AND ($4::date IS NULL OR ${BD('e.created_at')} <= $4)
              ORDER BY e.created_at DESC LIMIT ${MAX_ROWS}`,
            [courseId, batch, from, to]
          )).rows
        : [];

      const rows = [
        ...freeRows.map((r) => ({
          key: `f${r.id}`,
          kind: 'free',
          id: r.id,
          ref: regNo(r.id),
          name: r.name,
          phone: r.phone,
          location: r.location,
          courseId: free?.id ?? null,
          courseTitle: free?.title ?? 'Free computer course',
          batch: r.batch,
          status: r.admission_paid ? 'paid' : r.pending_payments ? 'pending' : 'unpaid',
          amount: r.amount_paid,
          how: null,
          createdAt: r.created_at,
          enrolled: Boolean(r.enrollment_id),
          certificateNo: r.certificate_revoked ? null : r.certificate_no,
          free: {
            admissionPaid: r.admission_paid,
            certificatePaid: r.certificate_paid,
            wantsCertificate: r.wants_certificate,
            pendingPayments: r.pending_payments,
            certificateNo: r.certificate_no,
            certificateRevoked: r.certificate_revoked,
          },
        })),
        ...orderRows.map((o) => ({
          key: `o${o.id}`,
          kind: 'order',
          id: o.id,
          ref: o.order_id,
          name: o.name,
          phone: o.phone,
          location: null,
          courseId: o.course_id,
          courseTitle: o.course_title,
          batch: o.batch,
          status: o.status === 'initiated' ? 'pending' : o.status, // paid | pending | cancelled | failed
          amount: Number(o.amount),
          how: {
            channel: o.channel, // online | cash | free
            source: o.source, // web | portal | offers | staff
            method: o.method,
            listPrice: o.list_price === null ? null : Number(o.list_price),
            discount: Number(o.discount ?? 0),
            coupon: o.coupon_code,
            campaign: o.campaign_slug,
            recordedBy: o.recorded_by,
          },
          createdAt: o.created_at,
          enrolled: Boolean(o.enrollment_id),
          certificateNo: o.certificate_revoked ? null : o.certificate_no,
        })),
        ...staffRows.map((e) => ({
          key: `e${e.id}`,
          kind: 'staff',
          id: e.id,
          ref: `ENR-${String(e.id).padStart(5, '0')}`,
          name: e.name,
          phone: e.phone,
          location: null,
          courseId: e.course_id,
          courseTitle: e.course_title,
          batch: e.batch,
          status: e.status === 'withdrawn' ? 'withdrawn' : 'added',
          amount: 0,
          how: { channel: 'staff', source: 'staff' },
          createdAt: e.created_at,
          enrolled: e.status !== 'withdrawn',
          certificateNo: e.certificate_revoked ? null : e.certificate_no,
        })),
      ].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)).slice(0, MAX_ROWS);

      const { rows: batches } = await pool.query(
        `SELECT code, course_id AS "courseId", to_char(start_date, 'YYYY-MM-DD') AS "startDate", is_current AS "isCurrent"
           FROM fc_batches ORDER BY start_date DESC NULLS LAST, id DESC`
      );
      // Seats only make sense for one free-course batch
      let seats = null;
      if (courseId === free?.id && batch) {
        const s = await pool.query(
          `SELECT b.seats, (SELECT COUNT(*)::int FROM fc_registrations r WHERE r.batch = b.code AND r.admission_paid) AS taken
             FROM fc_batches b WHERE b.code = $1`,
          [batch]
        );
        if (s.rows[0]) seats = { total: s.rows[0].seats, taken: s.rows[0].taken };
      }

      res.json({
        rows,
        truncated: freeRows.length + orderRows.length + staffRows.length > MAX_ROWS,
        courses: courses.map((c) => ({ id: c.id, title: c.title, builtin: c.source === 'builtin' })),
        batches,
        seats,
        serverTime: new Date().toISOString(),
      });
    } catch (error) {
      if (error instanceof HttpError) return res.status(error.status).json({ error: error.message });
      console.error('Registrations list failed:', error);
      res.status(500).json({ error: 'Could not load registrations' });
    }
  });
}
