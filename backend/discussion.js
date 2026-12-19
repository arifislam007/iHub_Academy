// Discussion: questions and answers per course + batch. Students ask and reply; staff answer and moderate
// (pin, lock, mark answered, hide/show threads and posts). Plain text only.

import rateLimit from 'express-rate-limit';
import { HttpError } from './authUtil.js';
import { makeScopeGuard, staffScope, allowsBatch } from './access.js';

export const DISCUSSION_SCHEMA = `
CREATE TABLE IF NOT EXISTS discussion_threads (
    id SERIAL PRIMARY KEY,
    course_id INT NOT NULL REFERENCES lms_courses(id) ON DELETE CASCADE,
    batch_code VARCHAR(20) NOT NULL,
    module_id INT REFERENCES lms_modules(id) ON DELETE SET NULL,
    author_student_id INT REFERENCES lms_students(id) ON DELETE CASCADE,
    author_staff_id INT REFERENCES staff_users(id) ON DELETE SET NULL,
    author_name VARCHAR(100) NOT NULL,
    title VARCHAR(150) NOT NULL,
    body TEXT NOT NULL,
    pinned BOOLEAN NOT NULL DEFAULT FALSE,
    locked BOOLEAN NOT NULL DEFAULT FALSE,
    answered BOOLEAN NOT NULL DEFAULT FALSE,
    hidden BOOLEAN NOT NULL DEFAULT FALSE,
    last_post_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS discussion_threads_batch ON discussion_threads (course_id, batch_code, last_post_at DESC);

CREATE TABLE IF NOT EXISTS discussion_posts (
    id SERIAL PRIMARY KEY,
    thread_id INT NOT NULL REFERENCES discussion_threads(id) ON DELETE CASCADE,
    author_student_id INT REFERENCES lms_students(id) ON DELETE CASCADE,
    author_staff_id INT REFERENCES staff_users(id) ON DELETE SET NULL,
    author_name VARCHAR(100) NOT NULL,
    body TEXT NOT NULL,
    hidden BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS discussion_posts_thread ON discussion_posts (thread_id, created_at);
`;

const cleanTitle = (v) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, 150);
const cleanBody = (v) => String(v ?? '').replace(/\r\n/g, '\n').replace(/\n{4,}/g, '\n\n\n').trim().slice(0, 3000);

const publicThread = (t, { staff = false } = {}) => ({
  id: t.id,
  courseId: t.course_id,
  courseTitle: t.course_title ?? null,
  courseTitleBn: t.course_title_bn ?? null,
  batch: t.batch_code,
  day: t.day_no ?? null,
  title: t.title,
  body: t.body,
  author: t.author_name,
  byStaff: Boolean(t.author_staff_id),
  mine: t.mine ?? undefined,
  pinned: t.pinned,
  locked: t.locked,
  answered: t.answered,
  hidden: staff ? t.hidden : undefined,
  replies: t.replies ?? 0,
  staffReplied: Boolean(t.staff_replied),
  lastPostAt: t.last_post_at,
  createdAt: t.created_at,
});

const publicPost = (p, { staff = false } = {}) => ({
  id: p.id,
  author: p.author_name,
  byStaff: Boolean(p.author_staff_id),
  mine: p.mine ?? undefined,
  body: p.hidden && !staff ? '' : p.body,
  hidden: p.hidden,
  createdAt: p.created_at,
});

const THREAD_SELECT = `
  SELECT t.*, c.title AS course_title, c.title_bn AS course_title_bn, m.day_no,
         (SELECT COUNT(*)::int FROM discussion_posts p WHERE p.thread_id = t.id AND NOT p.hidden) AS replies,
         EXISTS (SELECT 1 FROM discussion_posts p WHERE p.thread_id = t.id AND p.author_staff_id IS NOT NULL AND NOT p.hidden) AS staff_replied
    FROM discussion_threads t JOIN lms_courses c ON c.id = t.course_id LEFT JOIN lms_modules m ON m.id = t.module_id`;

export function registerDiscussionRoutes(app, { pool, requireTrainer, requireStudent, requireLmsHeader }) {
  const limiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 600, standardHeaders: 'draft-7', legacyHeaders: false, message: { error: 'Too many requests. Please try again later.' } });
  // Students: at most 20 questions/replies per 15 minutes
  const postLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 20, standardHeaders: 'draft-7', legacyHeaders: false, message: { error: 'অনেক বেশি পোস্ট করা হয়েছে। কিছুক্ষণ পর আবার চেষ্টা করুন।' } });
  const staff = [limiter, requireTrainer, makeScopeGuard(pool)];
  const base = '/api/lms/admin/discussion';

  const wrap = (fn) => async (req, res) => {
    try {
      await fn(req, res);
    } catch (error) {
      if (error instanceof HttpError) return res.status(error.status).json({ error: error.message });
      console.error(`Discussion ${req.method} ${req.path} failed:`, error);
      res.status(500).json({ error: 'Server error. Please try again.' });
    }
  };

  const loadThread = async (id) => {
    const { rows } = await pool.query(`${THREAD_SELECT} WHERE t.id = $1`, [Number(id)]);
    if (!rows[0]) throw new HttpError(404, 'Thread not found.');
    return rows[0];
  };

  // ----- student -----

  /** The student's running enrollments (course + batch). */
  const myEnrollments = async (studentId) =>
    (await pool.query(`SELECT course_id, batch FROM lms_enrollments WHERE student_id = $1 AND status NOT IN ('suspended', 'withdrawn')`, [studentId])).rows;

  async function studentThread(studentId, id) {
    const t = await loadThread(id);
    const mine = await myEnrollments(studentId);
    if (t.hidden || !mine.some((e) => e.course_id === t.course_id && e.batch === t.batch_code)) throw new HttpError(404, 'আলোচনাটি পাওয়া যায়নি।');
    return t;
  }

  // Threads of the student's courses (their own batch), newest activity first
  app.get('/api/lms/me/discussion', requireStudent, wrap(async (req, res) => {
    const { rows } = await pool.query(
      `${THREAD_SELECT}
        JOIN lms_enrollments e ON e.course_id = t.course_id AND e.batch = t.batch_code AND e.student_id = $1 AND e.status NOT IN ('suspended', 'withdrawn')
       WHERE NOT t.hidden
       ORDER BY t.pinned DESC, t.last_post_at DESC LIMIT 200`,
      [req.student.id]
    );
    const courses = await pool.query(
      `SELECT e.id AS enrollment_id, c.id, c.title, c.title_bn, e.batch FROM lms_enrollments e JOIN lms_courses c ON c.id = e.course_id
        WHERE e.student_id = $1 AND e.status NOT IN ('suspended', 'withdrawn') ORDER BY e.created_at DESC`,
      [req.student.id]
    );
    res.json({
      threads: rows.map((t) => publicThread({ ...t, mine: t.author_student_id === req.student.id })),
      courses: courses.rows.map((c) => ({ courseId: c.id, title: c.title, titleBn: c.title_bn, batch: c.batch })),
    });
  }));

  app.post('/api/lms/me/discussion', requireStudent, requireLmsHeader, postLimiter, wrap(async (req, res) => {
    const courseId = Number(req.body?.courseId);
    const e = (await myEnrollments(req.student.id)).find((x) => x.course_id === courseId);
    if (!e) throw new HttpError(400, 'কোর্সটি বেছে নিন।');
    const title = cleanTitle(req.body?.title);
    const body = cleanBody(req.body?.body);
    if (title.length < 3) throw new HttpError(400, 'প্রশ্নের শিরোনাম লিখুন।');
    if (body.length < 3) throw new HttpError(400, 'প্রশ্নটি বিস্তারিত লিখুন।');
    let moduleId = req.body?.moduleId ? Number(req.body.moduleId) : null;
    if (moduleId && !(await pool.query('SELECT 1 FROM lms_modules WHERE id = $1 AND course_id = $2', [moduleId, courseId])).rows[0]) moduleId = null;
    const { rows } = await pool.query(
      `INSERT INTO discussion_threads (course_id, batch_code, module_id, author_student_id, author_name, title, body)
            VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [courseId, e.batch, moduleId, req.student.id, req.student.name, title, body]
    );
    res.status(201).json({ id: rows[0].id });
  }));

  app.get('/api/lms/me/discussion/:id', requireStudent, wrap(async (req, res) => {
    const t = await studentThread(req.student.id, req.params.id);
    const { rows } = await pool.query('SELECT * FROM discussion_posts WHERE thread_id = $1 ORDER BY created_at', [t.id]);
    res.json({
      thread: publicThread({ ...t, mine: t.author_student_id === req.student.id }),
      posts: rows.filter((p) => !p.hidden).map((p) => publicPost({ ...p, mine: p.author_student_id === req.student.id })),
    });
  }));

  app.post('/api/lms/me/discussion/:id/posts', requireStudent, requireLmsHeader, postLimiter, wrap(async (req, res) => {
    const t = await studentThread(req.student.id, req.params.id);
    if (t.locked) throw new HttpError(409, 'এই আলোচনাটি বন্ধ করা হয়েছে — নতুন উত্তর দেওয়া যাবে না।');
    const body = cleanBody(req.body?.body);
    if (body.length < 2) throw new HttpError(400, 'উত্তর লিখুন।');
    await pool.query('INSERT INTO discussion_posts (thread_id, author_student_id, author_name, body) VALUES ($1, $2, $3, $4)', [t.id, req.student.id, req.student.name, body]);
    await pool.query('UPDATE discussion_threads SET last_post_at = NOW() WHERE id = $1', [t.id]);
    res.status(201).json({ ok: true });
  }));

  // ----- staff -----

  // Threads in the staff member's courses; filter = all | unanswered | hidden
  app.get(base, ...staff, wrap(async (req, res) => {
    const scope = await staffScope(pool, req);
    const params = [];
    let where = 'TRUE';
    if (req.query.course) {
      params.push(Number(req.query.course));
      where += ` AND t.course_id = $${params.length}`;
    }
    if (req.query.batch) {
      params.push(String(req.query.batch));
      where += ` AND t.batch_code = $${params.length}`;
    }
    if (req.query.filter === 'hidden') where += ' AND t.hidden';
    else where += ' AND NOT t.hidden';
    const { rows } = await pool.query(`${THREAD_SELECT} WHERE ${where} ORDER BY t.pinned DESC, t.last_post_at DESC LIMIT 300`, params);
    let list = rows.filter((t) => allowsBatch(scope, t.course_id, t.batch_code));
    if (req.query.filter === 'unanswered') list = list.filter((t) => !t.answered && !t.staff_replied && !t.locked);
    res.json({ threads: list.map((t) => publicThread(t, { staff: true })) });
  }));

  const staffThread = async (req) => {
    const t = await loadThread(req.params.id);
    if (!allowsBatch(await staffScope(pool, req), t.course_id, t.batch_code)) throw new HttpError(403, 'This course or batch is not assigned to you.');
    return t;
  };

  app.get(`${base}/:id`, ...staff, wrap(async (req, res) => {
    const t = await staffThread(req);
    const { rows } = await pool.query('SELECT * FROM discussion_posts WHERE thread_id = $1 ORDER BY created_at', [t.id]);
    res.json({ thread: publicThread(t, { staff: true }), posts: rows.map((p) => publicPost(p, { staff: true })) });
  }));

  // Staff reply (marks the thread answered unless told otherwise)
  app.post(`${base}/:id/posts`, ...staff, wrap(async (req, res) => {
    const t = await staffThread(req);
    const body = cleanBody(req.body?.body);
    if (body.length < 2) throw new HttpError(400, 'Write a reply.');
    await pool.query('INSERT INTO discussion_posts (thread_id, author_staff_id, author_name, body) VALUES ($1, $2, $3, $4)', [t.id, req.staff?.id ?? null, req.staff?.name ?? 'Trainer', body]);
    await pool.query('UPDATE discussion_threads SET last_post_at = NOW(), answered = CASE WHEN $2 THEN TRUE ELSE answered END WHERE id = $1', [t.id, req.body?.markAnswered !== false]);
    res.status(201).json({ ok: true });
  }));

  // Moderate a thread: pinned / locked / answered / hidden
  app.patch(`${base}/:id`, ...staff, wrap(async (req, res) => {
    const t = await staffThread(req);
    const flag = (k) => (typeof req.body?.[k] === 'boolean' ? req.body[k] : t[k]);
    await pool.query('UPDATE discussion_threads SET pinned = $2, locked = $3, answered = $4, hidden = $5 WHERE id = $1', [t.id, flag('pinned'), flag('locked'), flag('answered'), flag('hidden')]);
    res.json({ ok: true });
  }));

  // Hide or show one post
  app.patch(`${base}/:id/posts/:pid`, ...staff, wrap(async (req, res) => {
    const t = await staffThread(req);
    const { rowCount } = await pool.query('UPDATE discussion_posts SET hidden = $3 WHERE id = $2 AND thread_id = $1', [t.id, Number(req.params.pid), req.body?.hidden === true]);
    if (!rowCount) throw new HttpError(404, 'Post not found.');
    res.json({ ok: true });
  }));
}

/** Questions waiting for a staff answer (for the staff dashboard). */
export async function unansweredCount(pool, scope) {
  const { rows } = await pool.query(
    `SELECT t.course_id, t.batch_code FROM discussion_threads t
      WHERE NOT t.hidden AND NOT t.answered AND NOT t.locked
        AND NOT EXISTS (SELECT 1 FROM discussion_posts p WHERE p.thread_id = t.id AND p.author_staff_id IS NOT NULL AND NOT p.hidden)`
  );
  return rows.filter((r) => allowsBatch(scope, r.course_id, r.batch_code)).length;
}
