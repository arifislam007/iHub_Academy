// Courses made in the staff portal: create a course, add its days, write the guided lab /
// practice for each day, keep a question bank for its quizzes and add students.
//
// Slides, files and YouTube videos for a day use the existing material routes in lms.js,
// so they work the same for every course. Courses loaded from backend/content (source
// 'builtin') are rewritten on every start, so their structure, text and questions stay
// read-only here; their quiz settings and uploads can still be changed.
import crypto from 'node:crypto';
import path from 'node:path';
import { rm } from 'node:fs/promises';
import express from 'express';
import rateLimit from 'express-rate-limit';
import { normalizePhone, siteUrl } from './freeCourse.js';
import { hashSecret, HttpError } from './authUtil.js';
import { generatePin, UPLOAD_ROOT } from './lms.js';
import { cleanEmail, maskEmail, sendMail, enrolledMail, portalUrl } from './mailer.js';
import { recordCashOrder } from './shop.js';
import { makeScopeGuard, staffScope, allowsCourse, allowsBatch } from './access.js';
import { courseBatch, courseCurrentBatch } from './batches.js';
import {
  readSheet, parseQuestionRows, parseContentRows, toCsv, questionsToRows, contentToRows, QUESTION_TEMPLATE, CONTENT_TEMPLATE,
} from './sheetImport.js';

const MAX_SHEET = 5 * 1024 * 1024;

export const COURSE_CONTENT_PATH = /^\/api\/lms\/admin\/materials\/\d+\/content$/;

const QUIZ_KINDS = ['none', 'daily', 'final'];
const DIFFICULTIES = ['easy', 'medium', 'hard'];

// ---------- input cleaning ----------

const oneLine = (v, max) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const text = (v, max) => String(v ?? '').replace(/\r/g, '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim().slice(0, max);
const arr = (v, max) => (Array.isArray(v) ? v.slice(0, max) : []);
const lines = (v, maxItems, maxLen) => arr(v, maxItems * 2).map((x) => oneLine(x, maxLen)).filter(Boolean).slice(0, maxItems);

function intIn(v, min, max, label) {
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new HttpError(400, `${label} must be a whole number from ${min} to ${max}.`);
  return n;
}

/** Guided lab + practice + trainer notes, in the same shape as the built-in course JSON. */
export function cleanContent(body) {
  const g = body?.guide ?? {};
  const labs = arr(g.labs, 20)
    .map((l) => ({
      title: oneLine(l?.title, 200),
      goal: text(l?.goal, 600),
      steps: arr(l?.steps, 40).map((s) => ({ do: text(s?.do, 600), expect: text(s?.expect, 600) })).filter((s) => s.do),
      problems: arr(l?.problems, 20).map((p) => ({ problem: text(p?.problem, 400), fix: text(p?.fix, 600) })).filter((p) => p.problem && p.fix),
    }))
    .filter((l) => l.title || l.steps.length);
  for (const [i, l] of labs.entries()) if (!l.title) l.title = `Lab ${i + 1}`;
  const t = g.trainer ?? {};
  const trainer = { prep: lines(t.prep, 30, 400), tips: lines(t.tips, 30, 400), checklist: lines(t.checklist, 30, 400) };
  const hasTrainer = trainer.prep.length || trainer.tips.length || trainer.checklist.length;
  const guide = {
    intro: text(g.intro, 3000),
    goals: lines(g.goals, 20, 300),
    labs,
    shortcuts: arr(g.shortcuts, 40).map((s) => ({ keys: oneLine(s?.keys, 60), action: oneLine(s?.action, 200) })).filter((s) => s.keys && s.action),
    ...(hasTrainer ? { trainer } : {}),
  };
  const hasGuide = guide.intro || guide.goals.length || labs.length || guide.shortcuts.length || hasTrainer;

  const p = body?.practice ?? {};
  const tasks = arr(p.tasks, 30)
    .map((tk) => ({
      title: oneLine(tk?.title, 200),
      items: arr(tk?.items, 30)
        .map((it) => ({ type: it?.type === 'note' ? 'note' : 'step', text: text(it?.text, 600) }))
        .filter((it) => it.text),
      done: text(tk?.done, 400),
    }))
    .filter((tk) => tk.title || tk.items.length);
  for (const [i, tk] of tasks.entries()) if (!tk.title) tk.title = `Task ${i + 1}`;
  const practice = {
    instructions: text(p.instructions, 3000),
    tasks,
    extras: [],
    selfCheck: lines(p.selfCheck, 30, 300),
    homework: text(p.homework, 3000),
  };
  const hasPractice = practice.instructions || tasks.length || practice.selfCheck.length || practice.homework;
  return { guide: hasGuide ? guide : null, practice: hasPractice ? practice : null };
}

function cleanQuestion(body) {
  const prompt = text(body?.prompt, 1000);
  if (!prompt) throw new HttpError(400, 'Write the question.');
  const options = arr(body?.options, 6).map((o) => oneLine(o, 300));
  if (options.length < 2 || options.some((o) => !o)) throw new HttpError(400, 'Give 2 to 6 answer options and fill in every one.');
  if (new Set(options.map((o) => o.toLowerCase())).size !== options.length) throw new HttpError(400, 'Two answer options are the same.');
  const correct = Number(body?.correct);
  if (!Number.isInteger(correct) || correct < 0 || correct >= options.length) throw new HttpError(400, 'Choose the correct answer.');
  const difficulty = DIFFICULTIES.includes(body?.difficulty) ? body.difficulty : 'easy';
  return { prompt, options, correct, difficulty };
}

const publicCourse = (c) => ({
  id: c.id,
  slug: c.slug,
  title: c.title,
  titleBn: c.title_bn,
  description: c.description || '',
  status: c.status,
  builtin: c.source === 'builtin',
  createdBy: c.created_by,
  price: Math.round(Number(c.price ?? 0) * 100) / 100,
  onSale: Boolean(c.on_sale),
  saleBatch: c.sale_batch ?? '',
  certificateName: c.certificate_name ?? '',
  createdAt: c.created_at,
  updatedAt: c.updated_at,
  ...(c.days !== undefined ? { days: c.days, students: c.students, questions: c.questions } : {}),
});

const publicDay = (m) => ({
  id: m.id,
  day: m.day_no,
  titleBn: m.title_bn,
  titleEn: m.title_en,
  quizKind: m.quiz_kind,
  quizQuestions: m.quiz_questions,
  quizMinutes: m.quiz_minutes,
  slides: m.slide_count,
  questionCount: m.question_count ?? 0,
  attempts: m.attempts ?? 0,
  videos: m.videos ?? 0,
  files: m.files ?? 0,
  hasGuide: Boolean(m.content?.guide),
  hasPractice: Boolean(m.content?.practice),
  /** Topic tags, comma separated in storage */
  topics: m.topics ? m.topics.split(',').map((t) => t.trim()).filter(Boolean) : [],
});

const publicQuestion = (q) => ({
  id: q.id, prompt: q.prompt, options: q.options, correct: q.correct_index, difficulty: q.difficulty, code: q.code,
});

function slugify(title) {
  const base = String(title).toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50);
  return base || 'course';
}

// ---------- routes ----------

export function registerCourseRoutes(app, { pool, requireAdmin, requireTrainer }) {
  const limiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 400,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Too many requests. Please try again later.' },
  });
  // Trainers limited to their assigned courses/batches (see access.js)
  const trainer = [limiter, requireTrainer, makeScopeGuard(pool)];
  const admin = [limiter, requireAdmin];
  const base = '/api/lms/admin';

  const wrap = (fn) => async (req, res) => {
    try {
      await fn(req, res);
    } catch (error) {
      if (error instanceof HttpError) return res.status(error.status).json({ error: error.message });
      if (error.code === '23505') return res.status(409).json({ error: 'That already exists.' });
      console.error(`Courses ${req.method} ${req.path} failed:`, error);
      res.status(500).json({ error: 'Something went wrong on the server. Please try again.' });
    }
  };

  /** Run fn(client) in one transaction. */
  async function tx(fn) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const out = await fn(client);
      await client.query('COMMIT');
      return out;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  async function loadCourse(id, db = pool) {
    const { rows } = await db.query('SELECT * FROM lms_courses WHERE id = $1', [Number(id)]);
    if (!rows[0]) throw new HttpError(404, 'Course not found');
    return rows[0];
  }

  const assertCustom = (course, what) => {
    if (course.source === 'builtin') {
      throw new HttpError(403, `${what} of this course come from the course files and are reloaded on every restart, so they cannot be changed here.`);
    }
  };

  async function loadDay(id, db = pool) {
    const { rows } = await db.query(
      `SELECT m.*, c.source, c.slug FROM lms_modules m JOIN lms_courses c ON c.id = m.course_id WHERE m.id = $1`,
      [Number(id)]
    );
    if (!rows[0]) throw new HttpError(404, 'Day not found');
    return rows[0];
  }

  async function courseDays(courseId) {
    const { rows } = await pool.query(
      `SELECT m.*,
              (SELECT COUNT(*)::int FROM lms_questions q WHERE q.course_id = m.course_id AND q.day_no = m.day_no AND q.active AND q.qtype = 'mcq') AS question_count,
              (SELECT COUNT(*)::int FROM lms_attempts a WHERE a.module_id = m.id) AS attempts,
              (SELECT COUNT(*)::int FROM lms_videos v WHERE v.module_id = m.id) AS videos,
              (SELECT COUNT(*)::int FROM lms_resources r WHERE r.module_id = m.id) AS files
         FROM lms_modules m WHERE m.course_id = $1 ORDER BY m.day_no`,
      [courseId]
    );
    return rows.map(publicDay);
  }

  /** Validated quiz settings. A final exam draws from every day's questions. */
  function readQuiz(body, current = {}) {
    const kind = body.quizKind ?? current.quiz_kind ?? 'none';
    if (!QUIZ_KINDS.includes(kind)) throw new HttpError(400, 'Quiz type must be none, daily or final.');
    const questions = body.quizQuestions !== undefined ? intIn(body.quizQuestions, 1, 100, 'Number of questions') : current.quiz_questions ?? 10;
    const minutes = body.quizMinutes !== undefined ? intIn(body.quizMinutes, 1, 300, 'Quiz time (minutes)') : current.quiz_minutes ?? 10;
    return { kind, questions, minutes };
  }

  function readTitles(body, current = {}) {
    const titleBn = body.titleBn !== undefined ? oneLine(body.titleBn, 200) : current.title_bn;
    const titleEn = body.titleEn !== undefined ? oneLine(body.titleEn, 200) : current.title_en;
    if (!titleBn && !titleEn) throw new HttpError(400, 'Give the day a title.');
    return { titleBn: titleBn || titleEn, titleEn: titleEn || titleBn };
  }

  /** Delete upload folders/files belonging to these days (after their rows are gone). */
  async function removeDayFiles(slideDirs, storedNames) {
    for (const d of slideDirs.filter(Boolean)) await rm(path.join(UPLOAD_ROOT, d), { recursive: true, force: true }).catch(() => {});
    for (const f of storedNames) await rm(path.join(UPLOAD_ROOT, 'resources', f), { force: true }).catch(() => {});
  }

  // ----- courses -----

  // Every course with its size (trainers too: they pick a course in Class materials)
  app.get(`${base}/courses`, ...trainer, wrap(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT c.*,
              (SELECT COUNT(*)::int FROM lms_modules m WHERE m.course_id = c.id) AS days,
              (SELECT COUNT(*)::int FROM lms_enrollments e WHERE e.course_id = c.id) AS students,
              (SELECT COUNT(*)::int FROM lms_questions q WHERE q.course_id = c.id AND q.active AND q.qtype = 'mcq') AS questions
         FROM lms_courses c ORDER BY (c.source = 'builtin') DESC, c.created_at`
    );
    const scope = await staffScope(pool, req);
    res.json({ courses: rows.filter((c) => allowsCourse(scope, c.id)).map(publicCourse), limited: scope !== null });
  }));

  app.get(`${base}/courses/:id`, ...trainer, wrap(async (req, res) => {
    const course = await loadCourse(req.params.id);
    const [days, batches] = await Promise.all([
      courseDays(course.id),
      pool.query(
        `SELECT b.code AS batch, b.batch_no, to_char(b.start_date, 'YYYY-MM-DD') AS start_date, to_char(b.end_date, 'YYYY-MM-DD') AS end_date,
                b.is_current, b.admission_open,
                (SELECT COUNT(*)::int FROM lms_enrollments e WHERE e.course_id = b.course_id AND e.batch = b.code AND e.status <> 'withdrawn') AS n
           FROM fc_batches b WHERE b.course_id = $1 ORDER BY b.is_current DESC, b.start_date DESC NULLS LAST, b.id DESC`,
        [course.id]
      ),
    ]);
    const scope = await staffScope(pool, req);
    res.json({ course: publicCourse(course), days, batches: batches.rows.filter((b) => allowsBatch(scope, course.id, b.batch)) });
  }));

  app.post(`${base}/courses`, ...admin, wrap(async (req, res) => {
    const title = oneLine(req.body?.title, 150);
    const titleBn = oneLine(req.body?.titleBn, 150);
    if (!title && !titleBn) throw new HttpError(400, 'Give the course a name.');
    const description = text(req.body?.description, 500) || null;
    const days = req.body?.days === undefined ? 0 : intIn(req.body.days, 0, 60, 'Number of days');
    const course = await tx(async (client) => {
      const slugBase = slugify(title || 'course');
      let slug = slugBase;
      for (let i = 2; (await client.query('SELECT 1 FROM lms_courses WHERE slug = $1', [slug])).rowCount; i += 1) slug = `${slugBase}-${i}`;
      const { rows } = await client.query(
        `INSERT INTO lms_courses (slug, title, title_bn, description, status, source, created_by)
              VALUES ($1, $2, $3, $4, 'draft', 'custom', $5) RETURNING *`,
        [slug, title || titleBn, titleBn || title, description, req.staff?.name ?? null]
      );
      for (let d = 1; d <= days; d += 1) {
        await client.query(
          `INSERT INTO lms_modules (course_id, day_no, title_bn, title_en, quiz_kind, quiz_questions, quiz_minutes)
                VALUES ($1, $2, $3, $4, 'none', 10, 10)`,
          [rows[0].id, d, `দিন ${d}`, `Day ${d}`]
        );
      }
      return rows[0];
    });
    res.status(201).json({ course: publicCourse(course), days: await courseDays(course.id) });
  }));

  app.patch(`${base}/courses/:id`, ...admin, wrap(async (req, res) => {
    const course = await loadCourse(req.params.id);
    const b = req.body ?? {};
    const status = b.status ?? course.status;
    if (!['draft', 'published'].includes(status)) throw new HttpError(400, 'Status must be draft or published.');
    const renamed = (b.title !== undefined && oneLine(b.title, 150) !== course.title) || (b.titleBn !== undefined && oneLine(b.titleBn, 150) !== course.title_bn);
    if (renamed) assertCustom(course, 'The names');
    const title = b.title !== undefined ? oneLine(b.title, 150) : course.title;
    const titleBn = b.titleBn !== undefined ? oneLine(b.titleBn, 150) : course.title_bn;
    if (!title && !titleBn) throw new HttpError(400, 'Give the course a name.');
    const description = b.description !== undefined ? text(b.description, 500) || null : course.description;
    if (status === 'published' && course.status !== 'published') {
      const { rows } = await pool.query('SELECT COUNT(*)::int AS n FROM lms_modules WHERE course_id = $1', [course.id]);
      if (!rows[0].n) throw new HttpError(400, 'Add at least one day before publishing the course.');
    }
    // Selling: price (the certificate is included), open batch, name printed on the certificate
    let price = Number(course.price ?? 0);
    if (b.price !== undefined) {
      price = Number(b.price);
      if (!Number.isFinite(price) || price < 0 || price > 100000 || Math.round(price * 100) !== price * 100) throw new HttpError(400, 'Price must be between ৳0 and ৳100,000.');
    }
    const saleBatch = b.saleBatch !== undefined ? oneLine(b.saleBatch, 20) || null : course.sale_batch;
    if (saleBatch && !/^[\w-]{1,20}$/.test(saleBatch)) throw new HttpError(400, 'Batch: use letters, numbers, - or _ (up to 20).');
    const certificateName = b.certificateName !== undefined ? oneLine(b.certificateName, 150) || null : course.certificate_name;
    if (certificateName && !/^[A-Za-z0-9][A-Za-z0-9 &().,'+:\/-]*$/.test(certificateName)) {
      throw new HttpError(400, 'Certificate course name must be in English letters and numbers (the certificate font has no Bangla).');
    }
    const onSale = b.onSale !== undefined ? b.onSale === true : Boolean(course.on_sale) && status === 'published';
    if (onSale) {
      if (course.source === 'builtin') throw new HttpError(403, 'The free computer course has its own admission page and cannot be sold here.');
      if (status !== 'published') throw new HttpError(400, 'Publish the course before putting it on sale.');
      const cur = await courseCurrentBatch(pool, course.id);
      if (!cur) throw new HttpError(400, 'Create a batch for this course and make it current (Batches page) before putting the course on sale — buyers join the current batch.');
      if (!cur.admissionOpen) throw new HttpError(400, `Admission is closed for the current batch (${cur.code}). Open it on the Batches page first.`);
    }
    const { rows } = await pool.query(
      `UPDATE lms_courses SET title = $2, title_bn = $3, description = $4, status = $5, price = $6, on_sale = $7, sale_batch = $8,
              certificate_name = $9, updated_at = NOW() WHERE id = $1 RETURNING *`,
      [course.id, title || titleBn, titleBn || title, description, status, price, onSale && status === 'published', saleBatch, certificateName]
    );
    res.json({ course: publicCourse(rows[0]) });
  }));

  // Only an empty staff-made course can be deleted (no students), so no marks are ever lost
  app.delete(`${base}/courses/:id`, ...admin, wrap(async (req, res) => {
    const course = await loadCourse(req.params.id);
    if (course.source === 'builtin') throw new HttpError(403, 'This course comes with the website and cannot be deleted.');
    const files = await tx(async (client) => {
      const { rows } = await client.query('SELECT COUNT(*)::int AS n FROM lms_enrollments WHERE course_id = $1', [course.id]);
      if (rows[0].n) throw new HttpError(409, `This course has ${rows[0].n} student(s). Remove them first, or set the course back to draft to hide it.`);
      const paid = await client.query(`SELECT COUNT(*)::int AS n FROM lms_orders WHERE course_id = $1 AND status = 'paid'`, [course.id]);
      if (paid.rows[0].n) throw new HttpError(409, 'This course has payments on record, so it cannot be deleted. Set it back to draft instead.');
      await client.query('DELETE FROM lms_orders WHERE course_id = $1', [course.id]); // unpaid / cancelled attempts only
      const dirs = await client.query('SELECT slides_dir FROM lms_modules WHERE course_id = $1', [course.id]);
      const res2 = await client.query(
        'SELECT r.stored_name FROM lms_resources r JOIN lms_modules m ON m.id = r.module_id WHERE m.course_id = $1',
        [course.id]
      );
      await client.query('DELETE FROM lms_courses WHERE id = $1', [course.id]); // days, questions, videos… cascade
      return { dirs: dirs.rows.map((r) => r.slides_dir), stored: res2.rows.map((r) => r.stored_name) };
    });
    await removeDayFiles(files.dirs, files.stored);
    res.json({ success: true });
  }));

  // ----- days -----

  app.post(`${base}/courses/:id/days`, ...admin, wrap(async (req, res) => {
    const course = await loadCourse(req.params.id);
    assertCustom(course, 'The days');
    const titles = readTitles(req.body ?? {});
    const quiz = readQuiz(req.body ?? {});
    await tx(async (client) => {
      await client.query('SELECT id FROM lms_courses WHERE id = $1 FOR UPDATE', [course.id]);
      const { rows } = await client.query('SELECT COALESCE(MAX(day_no), 0) + 1 AS next FROM lms_modules WHERE course_id = $1', [course.id]);
      if (rows[0].next > 60) throw new HttpError(400, 'A course can have at most 60 days.');
      await client.query(
        `INSERT INTO lms_modules (course_id, day_no, title_bn, title_en, quiz_kind, quiz_questions, quiz_minutes)
              VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [course.id, rows[0].next, titles.titleBn, titles.titleEn, quiz.kind, quiz.questions, quiz.minutes]
      );
      await client.query('UPDATE lms_courses SET updated_at = NOW() WHERE id = $1', [course.id]);
    });
    res.status(201).json({ days: await courseDays(course.id) });
  }));

  // Titles (staff-made courses) and quiz settings (every course)
  app.patch(`${base}/days/:id`, ...admin, wrap(async (req, res) => {
    const m = await loadDay(req.params.id);
    const b = req.body ?? {};
    if (b.titleBn !== undefined || b.titleEn !== undefined) assertCustom(m, 'The day titles');
    const titles = readTitles(b, m);
    const quiz = readQuiz(b, m);
    if (quiz.kind !== m.quiz_kind && Number((await pool.query('SELECT COUNT(*) FROM lms_attempts WHERE module_id = $1', [m.id])).rows[0].count)) {
      throw new HttpError(409, 'Students have already taken this quiz, so its type cannot change. You can still change the number of questions and the time.');
    }
    // Topics: a list (or comma-separated text) of short tags; works for built-in courses too
    let topics = m.topics ?? null;
    if (b.topics !== undefined) {
      const list = (Array.isArray(b.topics) ? b.topics : String(b.topics ?? '').split(','))
        .map((t) => String(t).replace(/[,\s]+/g, ' ').trim().slice(0, 40)).filter(Boolean);
      topics = [...new Set(list)].slice(0, 12).join(', ').slice(0, 300) || null;
    }
    await pool.query(
      `UPDATE lms_modules SET title_bn = $2, title_en = $3, quiz_kind = $4, quiz_questions = $5, quiz_minutes = $6, topics = $7 WHERE id = $1`,
      [m.id, titles.titleBn, titles.titleEn, quiz.kind, quiz.questions, quiz.minutes, topics]
    );
    res.json({ days: await courseDays(m.course_id) });
  }));

  /** Swap two days of a course (their questions move with them). */
  async function swapDays(client, courseId, a, b) {
    for (const table of ['lms_modules', 'lms_questions']) {
      await client.query(`UPDATE ${table} SET day_no = -1 WHERE course_id = $1 AND day_no = $2`, [courseId, a]);
      await client.query(`UPDATE ${table} SET day_no = $3 WHERE course_id = $1 AND day_no = $2`, [courseId, b, a]);
      await client.query(`UPDATE ${table} SET day_no = $2 WHERE course_id = $1 AND day_no = -1`, [courseId, b]);
    }
  }

  app.post(`${base}/days/:id/move`, ...admin, wrap(async (req, res) => {
    const m = await loadDay(req.params.id);
    assertCustom(m, 'The days');
    const dir = req.body?.direction === 'up' ? -1 : req.body?.direction === 'down' ? 1 : 0;
    if (!dir) throw new HttpError(400, 'direction must be up or down');
    await tx(async (client) => {
      await client.query('SELECT id FROM lms_courses WHERE id = $1 FOR UPDATE', [m.course_id]);
      const other = await client.query('SELECT id FROM lms_modules WHERE course_id = $1 AND day_no = $2', [m.course_id, m.day_no + dir]);
      if (!other.rows[0]) throw new HttpError(400, dir < 0 ? 'This is already the first day.' : 'This is already the last day.');
      await swapDays(client, m.course_id, m.day_no, m.day_no + dir);
    });
    res.json({ days: await courseDays(m.course_id) });
  }));

  // Delete a day nobody has taken a quiz in; later days move up by one
  app.delete(`${base}/days/:id`, ...admin, wrap(async (req, res) => {
    const m = await loadDay(req.params.id);
    assertCustom(m, 'The days');
    const files = await tx(async (client) => {
      await client.query('SELECT id FROM lms_courses WHERE id = $1 FOR UPDATE', [m.course_id]);
      const att = await client.query('SELECT COUNT(*)::int AS n FROM lms_attempts WHERE module_id = $1', [m.id]);
      if (att.rows[0].n) throw new HttpError(409, `${att.rows[0].n} student(s) have taken this day's quiz, so it cannot be deleted.`);
      const stored = await client.query('SELECT stored_name FROM lms_resources WHERE module_id = $1', [m.id]);
      await client.query('DELETE FROM lms_modules WHERE id = $1', [m.id]);
      // Old questions of this day stay (attempts elsewhere may point at them) but stop being served
      await client.query('UPDATE lms_questions SET active = FALSE, day_no = -999 WHERE course_id = $1 AND day_no = $2', [m.course_id, m.day_no]);
      // Shift later days up (negate first: day numbers are unique per course)
      await client.query('UPDATE lms_modules SET day_no = -day_no WHERE course_id = $1 AND day_no > $2', [m.course_id, m.day_no]);
      await client.query('UPDATE lms_modules SET day_no = -day_no - 1 WHERE course_id = $1 AND day_no < 0', [m.course_id]);
      await client.query('UPDATE lms_questions SET day_no = day_no - 1 WHERE course_id = $1 AND day_no > $2', [m.course_id, m.day_no]);
      return { dirs: [m.slides_dir], stored: stored.rows.map((r) => r.stored_name) };
    });
    await removeDayFiles(files.dirs, files.stored);
    res.json({ days: await courseDays(m.course_id) });
  }));

  // ----- day content: guided lab, practice, trainer notes (trainers can edit) -----

  app.put(`${base}/materials/:moduleId/content`, ...trainer, express.json({ limit: '256kb' }), wrap(async (req, res) => {
    const m = await loadDay(req.params.moduleId);
    assertCustom(m, 'The guided lab and practice');
    const content = cleanContent(req.body ?? {});
    await pool.query(
      `UPDATE lms_modules SET content = $2, content_updated_by = $3, content_updated_at = NOW() WHERE id = $1`,
      [m.id, JSON.stringify(content), req.staff?.name ?? null]
    );
    res.json({ guide: content.guide, practice: content.practice });
  }));

  // ----- question bank (MCQ) for a day -----

  app.get(`${base}/materials/:moduleId/questions`, ...trainer, wrap(async (req, res) => {
    const m = await loadDay(req.params.moduleId);
    const { rows } = await pool.query(
      `SELECT * FROM lms_questions WHERE course_id = $1 AND day_no = $2 AND active AND qtype = 'mcq' ORDER BY id`,
      [m.course_id, m.day_no]
    );
    let poolSize = rows.length;
    if (m.quiz_kind === 'final') {
      const all = await pool.query(`SELECT COUNT(*)::int AS n FROM lms_questions WHERE course_id = $1 AND active AND qtype = 'mcq'`, [m.course_id]);
      poolSize = all.rows[0].n;
    }
    res.json({
      editable: m.source !== 'builtin',
      quiz: { kind: m.quiz_kind, questions: m.quiz_questions, minutes: m.quiz_minutes, poolSize },
      questions: rows.map(publicQuestion),
    });
  }));

  app.post(`${base}/materials/:moduleId/questions`, ...trainer, wrap(async (req, res) => {
    const m = await loadDay(req.params.moduleId);
    assertCustom(m, 'The questions');
    const q = cleanQuestion(req.body);
    const code = `C${m.course_id}-${crypto.randomBytes(5).toString('hex')}`;
    const { rows } = await pool.query(
      `INSERT INTO lms_questions (course_id, code, day_no, difficulty, qtype, marks, prompt, options, correct_index, active)
            VALUES ($1, $2, $3, $4, 'mcq', 1, $5, $6, $7, TRUE) RETURNING *`,
      [m.course_id, code, m.day_no, q.difficulty, q.prompt, JSON.stringify(q.options), q.correct]
    );
    res.status(201).json({ question: publicQuestion(rows[0]) });
  }));

  async function loadQuestion(id) {
    const { rows } = await pool.query(
      `SELECT q.*, c.source FROM lms_questions q JOIN lms_courses c ON c.id = q.course_id WHERE q.id = $1 AND q.active`,
      [Number(id)]
    );
    if (!rows[0]) throw new HttpError(404, 'Question not found');
    assertCustom(rows[0], 'The questions');
    return rows[0];
  }

  // Edit = retire the old row and add a new one, so results already given keep their original wording
  app.patch(`${base}/questions/:id`, ...trainer, wrap(async (req, res) => {
    const old = await loadQuestion(req.params.id);
    const q = cleanQuestion(req.body);
    const used = (await pool.query(`SELECT 1 FROM lms_attempts WHERE items @> $1::jsonb LIMIT 1`, [JSON.stringify([{ q: old.id }])])).rowCount > 0;
    let row;
    if (!used) {
      ({ rows: [row] } = await pool.query(
        `UPDATE lms_questions SET prompt = $2, options = $3, correct_index = $4, difficulty = $5 WHERE id = $1 RETURNING *`,
        [old.id, q.prompt, JSON.stringify(q.options), q.correct, q.difficulty]
      ));
    } else {
      row = await tx(async (client) => {
        await client.query('UPDATE lms_questions SET active = FALSE WHERE id = $1', [old.id]);
        const { rows } = await client.query(
          `INSERT INTO lms_questions (course_id, code, day_no, difficulty, qtype, marks, prompt, options, correct_index, active)
                VALUES ($1, $2, $3, $4, 'mcq', 1, $5, $6, $7, TRUE) RETURNING *`,
          [old.course_id, `C${old.course_id}-${crypto.randomBytes(5).toString('hex')}`, old.day_no, q.difficulty, q.prompt, JSON.stringify(q.options), q.correct]
        );
        return rows[0];
      });
    }
    res.json({ question: publicQuestion(row) });
  }));

  // Questions are retired, never removed: past attempts still show them in the answer sheet
  app.delete(`${base}/questions/:id`, ...trainer, wrap(async (req, res) => {
    const q = await loadQuestion(req.params.id);
    await pool.query('UPDATE lms_questions SET active = FALSE WHERE id = $1', [q.id]);
    res.json({ success: true });
  }));

  // ----- spreadsheet upload / download (lab & practice, quiz questions) -----

  const sheetBody = express.raw({ type: () => true, limit: MAX_SHEET });
  const fileNameOf = (req) => {
    try {
      return path.basename(decodeURIComponent(String(req.get('x-file-name') || ''))).slice(0, 200);
    } catch {
      return '';
    }
  };
  const sendCsv = (res, name, rows) => {
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${name.replace(/[^\w.-]/g, '_')}"`);
    res.send(toCsv(rows));
  };

  // Blank templates with example rows
  app.get(`${base}/templates/:kind`, ...trainer, wrap(async (req, res) => {
    if (req.params.kind === 'questions.csv') return sendCsv(res, 'quiz-questions-template.csv', QUESTION_TEMPLATE);
    if (req.params.kind === 'lab-practice.csv') return sendCsv(res, 'lab-practice-template.csv', CONTENT_TEMPLATE);
    throw new HttpError(404, 'Template not found');
  }));

  // What a day has now, in the same layout (edit in Excel and upload again)
  app.get(`${base}/materials/:moduleId/questions.csv`, ...trainer, wrap(async (req, res) => {
    const m = await loadDay(req.params.moduleId);
    const { rows } = await pool.query(
      `SELECT * FROM lms_questions WHERE course_id = $1 AND day_no = $2 AND active AND qtype = 'mcq' ORDER BY id`,
      [m.course_id, m.day_no]
    );
    sendCsv(res, `${m.slug}-day${m.day_no}-questions.csv`, questionsToRows(rows.map((q) => ({ day: q.day_no, prompt: q.prompt, options: q.options, correct: q.correct_index, difficulty: q.difficulty }))));
  }));

  app.get(`${base}/materials/:moduleId/lab-practice.csv`, ...trainer, wrap(async (req, res) => {
    const m = await loadDay(req.params.moduleId);
    sendCsv(res, `${m.slug}-day${m.day_no}-lab-practice.csv`, contentToRows(m.content));
  }));

  // Upload quiz questions. ?preview=1 only checks the file. ?mode=replace retires the
  // current questions of the days in the file first (past results keep their wording).
  app.post(`${base}/materials/:moduleId/questions/import`, ...trainer, sheetBody, wrap(async (req, res) => {
    const m = await loadDay(req.params.moduleId);
    assertCustom(m, 'The questions');
    const replace = req.query.mode === 'replace';
    const parsed = parseQuestionRows(readSheet(req.body, fileNameOf(req)), { defaultDay: m.day_no });
    const { rows: dayRows } = await pool.query('SELECT day_no FROM lms_modules WHERE course_id = $1', [m.course_id]);
    const validDays = new Set(dayRows.map((d) => d.day_no));
    const errors = [...parsed.errors];
    const questions = parsed.questions.filter((q) => {
      if (validDays.has(q.day)) return true;
      errors.push({ row: q.row, error: `This course has no Day ${q.day}.`, text: q.prompt.slice(0, 80) });
      return false;
    });
    errors.sort((a, b) => a.row - b.row);
    const byDay = {};
    for (const q of questions) byDay[q.day] = (byDay[q.day] || 0) + 1;
    const summary = {
      questions: questions.length,
      byDay,
      errors,
      sample: questions.slice(0, 5).map(({ row, ...q }) => q), // eslint-disable-line no-unused-vars
      mode: replace ? 'replace' : 'add',
    };
    if (req.query.preview === '1') return res.json({ preview: true, ...summary });
    if (!questions.length) throw new HttpError(400, errors.length ? `No question could be imported. First problem — row ${errors[0].row}: ${errors[0].error}` : 'The file has no questions.');
    const retired = await tx(async (client) => {
      let n = 0;
      if (replace) {
        const r = await client.query(
          `UPDATE lms_questions SET active = FALSE WHERE course_id = $1 AND day_no = ANY($2) AND active`,
          [m.course_id, Object.keys(byDay).map(Number)]
        );
        n = r.rowCount;
      }
      for (const q of questions) {
        await client.query(
          `INSERT INTO lms_questions (course_id, code, day_no, difficulty, qtype, marks, prompt, options, correct_index, active)
                VALUES ($1, $2, $3, $4, 'mcq', 1, $5, $6, $7, TRUE)`,
          [m.course_id, `C${m.course_id}-${crypto.randomBytes(5).toString('hex')}`, q.day, q.difficulty, q.prompt, JSON.stringify(q.options), q.correct]
        );
      }
      return n;
    });
    res.status(201).json({ imported: questions.length, retired, ...summary });
  }));

  // Upload a day's guided lab / practice / trainer notes. Replaces what the day has.
  app.post(`${base}/materials/:moduleId/content/import`, ...trainer, sheetBody, wrap(async (req, res) => {
    const m = await loadDay(req.params.moduleId);
    assertCustom(m, 'The guided lab and practice');
    const { content: raw, errors } = parseContentRows(readSheet(req.body, fileNameOf(req)));
    const content = cleanContent(raw);
    const g = content.guide;
    const p = content.practice;
    const summary = {
      errors,
      counts: {
        goals: g?.goals.length ?? 0,
        labs: g?.labs.length ?? 0,
        steps: g?.labs.reduce((n, l) => n + l.steps.length, 0) ?? 0,
        problems: g?.labs.reduce((n, l) => n + l.problems.length, 0) ?? 0,
        shortcuts: g?.shortcuts.length ?? 0,
        tasks: p?.tasks.length ?? 0,
        selfCheck: p?.selfCheck.length ?? 0,
        trainerNotes: g?.trainer ? g.trainer.prep.length + g.trainer.tips.length + g.trainer.checklist.length : 0,
        intro: Boolean(g?.intro),
        homework: Boolean(p?.homework),
      },
      labs: (g?.labs ?? []).map((l) => ({ title: l.title, steps: l.steps.length })),
      tasks: (p?.tasks ?? []).map((t) => ({ title: t.title, lines: t.items.length })),
    };
    if (req.query.preview === '1') return res.json({ preview: true, ...summary });
    if (!g && !p) throw new HttpError(400, errors.length ? `Nothing could be imported. First problem — row ${errors[0].row}: ${errors[0].error}` : 'The file has no content.');
    await pool.query(
      `UPDATE lms_modules SET content = $2, content_updated_by = $3, content_updated_at = NOW() WHERE id = $1`,
      [m.id, JSON.stringify(content), req.staff?.name ?? null]
    );
    res.status(201).json({ imported: true, ...summary });
  }));

  // ----- students of a staff-made course -----

  // Add one student (login = mobile + PIN). A PIN is returned only when a new one was made.
  app.post(`${base}/courses/:id/students`, ...trainer, wrap(async (req, res) => {
    const course = await loadCourse(req.params.id);
    assertCustom(course, 'Students');
    const name = oneLine(req.body?.name, 100);
    const phone = normalizePhone(String(req.body?.phone ?? ''));
    const batch = oneLine(req.body?.batch, 20);
    if (!name) throw new HttpError(400, 'Enter the student’s name.');
    if (!phone) throw new HttpError(400, 'Enter a valid Bangladeshi mobile number (01XXXXXXXXX).');
    if (!/^[\w-]{1,20}$/.test(batch)) throw new HttpError(400, 'Choose a batch.');
    // Optional: login details are emailed here
    const rawEmail = String(req.body?.email ?? '').trim();
    const email = rawEmail ? cleanEmail(rawEmail) : null;
    if (rawEmail && !email) throw new HttpError(400, 'Enter a valid email address, or leave it empty.');
    if (!(await courseBatch(pool, course.id, batch))) {
      throw new HttpError(400, `“${batch}” is not a batch of this course. Each batch belongs to one course — create one for this course on the Batches page.`);
    }
    let cash = null;
    if (req.body?.cashAmount !== undefined && req.body.cashAmount !== '' && req.body.cashAmount !== null) {
      cash = Number(req.body.cashAmount);
      if (req.staff?.role !== 'admin') throw new HttpError(403, 'Only an admin can record a cash payment.');
      if (!Number.isFinite(cash) || cash <= 0 || cash > 100000) throw new HttpError(400, 'Cash received must be more than ৳0.');
    }
    const out = await tx(async (client) => {
      const st = await client.query(
        `INSERT INTO lms_students (phone, name) VALUES ($1, $2)
         ON CONFLICT (phone) DO UPDATE SET updated_at = NOW() RETURNING *`,
        [phone, name]
      );
      const student = st.rows[0];
      let pin = null;
      if (!student.pin_hash) {
        pin = generatePin();
        await client.query('UPDATE lms_students SET pin_hash = $2 WHERE id = $1', [student.id, await hashSecret(pin)]);
      }
      // A student without an email gets the one staff entered (if no other login uses it)
      if (email && !student.email) {
        const taken = await client.query('SELECT 1 FROM lms_students WHERE lower(email) = $1 AND id <> $2', [email, student.id]);
        if (!taken.rows[0]) {
          await client.query('UPDATE lms_students SET email = $2 WHERE id = $1', [student.id, email]);
          student.email = email;
        }
      }
      const enr = await client.query(
        `INSERT INTO lms_enrollments (student_id, course_id, batch) VALUES ($1, $2, $3)
         ON CONFLICT (student_id, course_id, batch) DO NOTHING RETURNING id`,
        [student.id, course.id, batch]
      );
      if (!enr.rows[0]) throw new HttpError(409, `${student.name} (${phone}) is already in this course for batch ${batch}.`);
      if (cash) await recordCashOrder(client, { courseId: course.id, name: student.name, phone, batch, amount: cash, recordedBy: req.staff?.name ?? null, enrollmentId: enr.rows[0].id });
      return { name: student.name, phone, studentId: student.id, enrollmentId: enr.rows[0].id, batch, pin, existing: !pin, loginEmail: student.email || null };
    });
    // Login details by email (to the student's login email, or the one entered now)
    const mailTo = out.loginEmail || email;
    out.emailed = mailTo
      ? await sendMail(pool, {
          to: mailTo,
          kind: 'enrolled',
          ...enrolledMail({ name: out.name, courseTitle: course.title_bn || course.title, batch, login: { phone, email: out.loginEmail, pin: out.pin, portalUrl: portalUrl(siteUrl(req)) } }),
        })
      : false;
    out.emailedTo = out.emailed ? maskEmail(mailTo) : null;
    delete out.loginEmail;
    res.status(201).json(out);
  }));

  // ----- withdraw / reinstate (admins only, any course) -----

  async function loadEnrollment(id) {
    const { rows } = await pool.query(
      `SELECT e.*, st.name, c.source FROM lms_enrollments e
         JOIN lms_students st ON st.id = e.student_id JOIN lms_courses c ON c.id = e.course_id WHERE e.id = $1`,
      [Number(id)]
    );
    if (!rows[0]) throw new HttpError(404, 'Enrollment not found');
    return rows[0];
  }

  // The student loses access to this course and leaves the class lists. Marks, ticks and any
  // certificate are kept, so a reinstate brings everything back.
  app.post(`${base}/enrollments/:id/withdraw`, ...admin, wrap(async (req, res) => {
    const e = await loadEnrollment(req.params.id);
    if (e.status === 'withdrawn') throw new HttpError(409, `${e.name} is already withdrawn.`);
    const reason = oneLine(req.body?.reason, 300) || null;
    await tx(async (client) => {
      await client.query(
        `UPDATE lms_enrollments SET status = 'withdrawn', withdrawn_at = NOW(), withdrawn_by = $2, withdraw_reason = $3 WHERE id = $1`,
        [e.id, req.staff?.name ?? null, reason]
      );
      // Sign the student out if this was their last course they can open
      await client.query(
        `DELETE FROM lms_sessions WHERE student_id = $1
            AND NOT EXISTS (SELECT 1 FROM lms_enrollments WHERE student_id = $1 AND status NOT IN ('suspended', 'withdrawn'))`,
        [e.student_id]
      );
    });
    res.json({ id: e.id, status: 'withdrawn' });
  }));

  app.post(`${base}/enrollments/:id/reinstate`, ...admin, wrap(async (req, res) => {
    const e = await loadEnrollment(req.params.id);
    if (e.status !== 'withdrawn') throw new HttpError(409, `${e.name} is not withdrawn.`);
    const { rows } = await pool.query(
      `UPDATE lms_enrollments SET status = CASE WHEN approved_at IS NOT NULL THEN 'completed' ELSE 'active' END,
              withdrawn_at = NULL, withdrawn_by = NULL, withdraw_reason = NULL
        WHERE id = $1 RETURNING id, status`,
      [e.id]
    );
    res.json(rows[0]);
  }));

  // Delete a student's enrollment in a staff-made course (only before they have any quiz result)
  app.delete(`${base}/enrollments/:id`, ...admin, wrap(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT e.*, c.source FROM lms_enrollments e JOIN lms_courses c ON c.id = e.course_id WHERE e.id = $1`,
      [Number(req.params.id)]
    );
    const e = rows[0];
    if (!e) throw new HttpError(404, 'Enrollment not found');
    if (e.source === 'builtin' || e.registration_id) throw new HttpError(403, 'Free-course students are managed from their registration. Use Block instead.');
    const att = await pool.query('SELECT COUNT(*)::int AS n FROM lms_attempts WHERE enrollment_id = $1', [e.id]);
    if (att.rows[0].n) throw new HttpError(409, 'This student already has quiz results. Use Block instead, so the results are kept.');
    await pool.query('DELETE FROM lms_enrollments WHERE id = $1', [e.id]);
    res.json({ success: true });
  }));
}
