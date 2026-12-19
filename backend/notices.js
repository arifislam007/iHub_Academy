// Notice board: announcements for everyone, one course, or one batch.
// Staff write them (limited trainers only for their own courses/batches); students see them on the portal.

import rateLimit from 'express-rate-limit';
import { HttpError } from './authUtil.js';
import { makeScopeGuard, staffScope, allowsCourse, allowsBatch } from './access.js';
import { mailConfigured, sendMail, noticeMail, portalUrl } from './mailer.js';
import { siteUrl } from './freeCourse.js';

export const NOTICES_SCHEMA = `
CREATE TABLE IF NOT EXISTS notices (
    id SERIAL PRIMARY KEY,
    title VARCHAR(150) NOT NULL,
    body TEXT NOT NULL,
    audience VARCHAR(10) NOT NULL DEFAULT 'all',
    course_id INT REFERENCES lms_courses(id) ON DELETE CASCADE,
    batch_code VARCHAR(20),
    pinned BOOLEAN NOT NULL DEFAULT FALSE,
    publish_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ,
    emailed_at TIMESTAMPTZ,
    emailed_count INT NOT NULL DEFAULT 0,
    created_by_id INT REFERENCES staff_users(id) ON DELETE SET NULL,
    created_by VARCHAR(100),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS notices_publish ON notices (publish_at DESC);

CREATE TABLE IF NOT EXISTS notice_reads (
    notice_id INT NOT NULL REFERENCES notices(id) ON DELETE CASCADE,
    student_id INT NOT NULL REFERENCES lms_students(id) ON DELETE CASCADE,
    read_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (notice_id, student_id)
);
`;

const MAX_EMAILS = 500;
const isDateTime = (v) => typeof v === 'string' && !Number.isNaN(Date.parse(v));

// Students who can see a notice: everyone running a course, or those of its course / batch
const AUDIENCE_SQL = `
  (n.audience = 'all'
   OR (n.audience = 'course' AND EXISTS (SELECT 1 FROM lms_enrollments e WHERE e.student_id = $1 AND e.course_id = n.course_id AND e.status NOT IN ('suspended', 'withdrawn')))
   OR (n.audience = 'batch' AND EXISTS (SELECT 1 FROM lms_enrollments e WHERE e.student_id = $1 AND e.course_id = n.course_id AND e.batch = n.batch_code AND e.status NOT IN ('suspended', 'withdrawn'))))
  AND n.publish_at <= NOW() AND (n.expires_at IS NULL OR n.expires_at > NOW())`;

const publicNotice = (r) => ({
  id: r.id,
  title: r.title,
  body: r.body,
  audience: r.audience,
  courseId: r.course_id,
  courseTitle: r.course_title ?? null,
  batch: r.batch_code,
  pinned: r.pinned,
  publishAt: r.publish_at,
  expiresAt: r.expires_at,
  emailedAt: r.emailed_at,
  emailedCount: r.emailed_count,
  createdBy: r.created_by,
  createdAt: r.created_at,
  reads: r.reads ?? undefined,
});

/** Unread notices count + the newest few, for the student dashboard. */
export async function studentNoticeSummary(pool, studentId) {
  const { rows } = await pool.query(
    `SELECT n.id, n.title, n.pinned, n.publish_at, (r.student_id IS NOT NULL) AS read
       FROM notices n LEFT JOIN notice_reads r ON r.notice_id = n.id AND r.student_id = $1
      WHERE ${AUDIENCE_SQL}
      ORDER BY n.pinned DESC, n.publish_at DESC LIMIT 50`,
    [studentId]
  );
  return { unread: rows.filter((r) => !r.read).length, latest: rows.slice(0, 3).map((r) => ({ id: r.id, title: r.title, pinned: r.pinned, publishAt: r.publish_at, read: r.read })) };
}

export function registerNoticeRoutes(app, { pool, requireTrainer, requireStudent, requireLmsHeader }) {
  const limiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 400, standardHeaders: 'draft-7', legacyHeaders: false, message: { error: 'Too many requests. Please try again later.' } });
  const staff = [limiter, requireTrainer, makeScopeGuard(pool)];
  const base = '/api/lms/admin/notices';

  const wrap = (fn) => async (req, res) => {
    try {
      await fn(req, res);
    } catch (error) {
      if (error instanceof HttpError) return res.status(error.status).json({ error: error.message });
      console.error(`Notices ${req.method} ${req.path} failed:`, error);
      res.status(500).json({ error: 'Server error. Please try again.' });
    }
  };

  /** Can this staff member reach the notice's audience? (limited trainers: only their courses/batches) */
  const canReach = (scope, audience, courseId, batch) =>
    scope === null || (audience === 'course' && allowsCourse(scope, courseId) && scope.get(Number(courseId)) === null) || (audience === 'batch' && allowsBatch(scope, courseId, batch));

  async function readFields(req, body) {
    const title = String(body?.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 150);
    const text = String(body?.body ?? '').replace(/\r\n/g, '\n').trim().slice(0, 5000);
    if (title.length < 2) throw new HttpError(400, 'Enter a title.');
    if (!text) throw new HttpError(400, 'Write the notice.');
    const audience = ['all', 'course', 'batch'].includes(body?.audience) ? body.audience : 'all';
    const courseId = audience === 'all' ? null : Number(body?.courseId);
    const batch = audience === 'batch' ? String(body?.batch ?? '').trim() : null;
    if (audience !== 'all') {
      const c = (await pool.query('SELECT 1 FROM lms_courses WHERE id = $1', [courseId])).rows[0];
      if (!c) throw new HttpError(400, 'Choose a course.');
    }
    if (audience === 'batch') {
      const b = (await pool.query('SELECT 1 FROM fc_batches WHERE code = $1 AND course_id = $2', [batch, courseId])).rows[0];
      if (!b) throw new HttpError(400, 'Choose a batch of this course.');
    }
    const scope = await staffScope(pool, req);
    if (!canReach(scope, audience, courseId, batch)) {
      throw new HttpError(403, audience === 'all' ? 'You can post notices only to your assigned courses or batches.' : 'This course or batch is not assigned to you.');
    }
    const publishAt = isDateTime(body?.publishAt) ? new Date(body.publishAt) : new Date();
    const expiresAt = isDateTime(body?.expiresAt) ? new Date(body.expiresAt) : null;
    if (expiresAt && expiresAt <= publishAt) throw new HttpError(400, 'The notice must end after it starts showing.');
    return { title, text, audience, courseId, batch, pinned: body?.pinned === true, publishAt, expiresAt };
  }

  /** Email a notice to the students in its audience who have an email (once). */
  async function emailNotice(req, id) {
    if (!(await mailConfigured(pool))) throw new HttpError(409, 'Email is not set up yet (Settings › Email). The notice is saved and shows on the portal.');
    const n = (await pool.query('SELECT * FROM notices WHERE id = $1', [id])).rows[0];
    const { rows } = await pool.query(
      `SELECT DISTINCT st.id, st.name, st.email FROM lms_students st JOIN lms_enrollments e ON e.student_id = st.id
        WHERE st.email IS NOT NULL AND e.status NOT IN ('suspended', 'withdrawn')
          AND ($1 = 'all' OR e.course_id = $2) AND ($1 <> 'batch' OR e.batch = $3)
        LIMIT $4`,
      [n.audience, n.course_id, n.batch_code, MAX_EMAILS]
    );
    const portal = portalUrl(siteUrl(req));
    await pool.query('UPDATE notices SET emailed_at = NOW() WHERE id = $1', [id]);
    // Sent in the background (one by one), so a big batch never hits a request timeout
    (async () => {
      let sent = 0;
      for (const st of rows) {
        if (await sendMail(pool, { to: st.email, kind: 'notice', ...noticeMail({ name: st.name, title: n.title, body: n.body, portalUrl: portal }) })) sent += 1;
      }
      await pool.query('UPDATE notices SET emailed_count = emailed_count + $2 WHERE id = $1', [id, sent]).catch(() => {});
    })().catch((e) => console.error('Notice emails failed:', e.message));
    return { queued: rows.length };
  }

  // ----- staff -----

  app.get(base, ...staff, wrap(async (req, res) => {
    const scope = await staffScope(pool, req);
    const { rows } = await pool.query(
      `SELECT n.*, c.title AS course_title, (SELECT COUNT(*)::int FROM notice_reads r WHERE r.notice_id = n.id) AS reads
         FROM notices n LEFT JOIN lms_courses c ON c.id = n.course_id
        ORDER BY n.pinned DESC, n.publish_at DESC LIMIT 200`
    );
    // Limited trainers see notices for everyone and for their own courses/batches
    const visible = rows.filter((n) => scope === null || n.audience === 'all' || (n.audience === 'course' ? allowsCourse(scope, n.course_id) : allowsBatch(scope, n.course_id, n.batch_code)));
    res.json({ notices: visible.map(publicNotice), canPostToAll: scope === null, emailReady: await mailConfigured(pool) });
  }));

  app.post(base, ...staff, wrap(async (req, res) => {
    const f = await readFields(req, req.body);
    const { rows } = await pool.query(
      `INSERT INTO notices (title, body, audience, course_id, batch_code, pinned, publish_at, expires_at, created_by_id, created_by)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
      [f.title, f.text, f.audience, f.courseId, f.batch, f.pinned, f.publishAt, f.expiresAt, req.staff?.id ?? null, req.staff?.name ?? null]
    );
    const out = { id: rows[0].id };
    if (req.body?.email === true) {
      try {
        out.email = await emailNotice(req, rows[0].id);
      } catch (error) {
        out.emailError = error instanceof HttpError ? error.message : 'The emails could not be sent.';
      }
    }
    res.status(201).json(out);
  }));

  app.patch(`${base}/:id`, ...staff, wrap(async (req, res) => {
    const id = Number(req.params.id);
    if (!(await pool.query('SELECT 1 FROM notices WHERE id = $1', [id])).rows[0]) throw new HttpError(404, 'Notice not found.');
    const f = await readFields(req, req.body);
    await pool.query(
      `UPDATE notices SET title = $2, body = $3, audience = $4, course_id = $5, batch_code = $6, pinned = $7, publish_at = $8, expires_at = $9, updated_at = NOW() WHERE id = $1`,
      [id, f.title, f.text, f.audience, f.courseId, f.batch, f.pinned, f.publishAt, f.expiresAt]
    );
    res.json({ id });
  }));

  app.post(`${base}/:id/email`, ...staff, wrap(async (req, res) => {
    const id = Number(req.params.id);
    if (!(await pool.query('SELECT 1 FROM notices WHERE id = $1', [id])).rows[0]) throw new HttpError(404, 'Notice not found.');
    res.json(await emailNotice(req, id));
  }));

  app.delete(`${base}/:id`, ...staff, wrap(async (req, res) => {
    const { rowCount } = await pool.query('DELETE FROM notices WHERE id = $1', [Number(req.params.id)]);
    if (!rowCount) throw new HttpError(404, 'Notice not found.');
    res.json({ deleted: true });
  }));

  // ----- student -----

  app.get('/api/lms/me/notices', requireStudent, wrap(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT n.*, c.title AS course_title, (r.student_id IS NOT NULL) AS read
         FROM notices n LEFT JOIN lms_courses c ON c.id = n.course_id
         LEFT JOIN notice_reads r ON r.notice_id = n.id AND r.student_id = $1
        WHERE ${AUDIENCE_SQL}
        ORDER BY n.pinned DESC, n.publish_at DESC LIMIT 100`,
      [req.student.id]
    );
    res.json({
      notices: rows.map((r) => ({ id: r.id, title: r.title, body: r.body, pinned: r.pinned, publishAt: r.publish_at, courseTitle: r.audience === 'all' ? null : r.course_title, batch: r.batch_code, read: r.read })),
    });
  }));

  // Mark notices as read (only ones the student can see)
  app.post('/api/lms/me/notices/read', requireStudent, requireLmsHeader, wrap(async (req, res) => {
    const ids = (Array.isArray(req.body?.ids) ? req.body.ids : []).map(Number).filter(Number.isInteger).slice(0, 100);
    if (!ids.length) return res.json({ marked: 0 });
    const { rowCount } = await pool.query(
      `INSERT INTO notice_reads (notice_id, student_id)
       SELECT n.id, $1 FROM notices n WHERE n.id = ANY($2) AND ${AUDIENCE_SQL}
       ON CONFLICT DO NOTHING`,
      [req.student.id, ids]
    );
    res.json({ marked: rowCount });
  }));
}
