// Assignments: trainers set work (for a course or one batch); students answer with text and/or files;
// trainers grade with marks and feedback. Marks are kept apart from quiz marks and certificates.

import crypto from 'node:crypto';
import path from 'node:path';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import express from 'express';
import rateLimit from 'express-rate-limit';
import { HttpError } from './authUtil.js';
import { UPLOAD_ROOT } from './lms.js';
import { makeScopeGuard, staffScope, allowsCourse, allowsBatch } from './access.js';

export const ASSIGNMENTS_SCHEMA = `
CREATE TABLE IF NOT EXISTS assignments (
    id SERIAL PRIMARY KEY,
    course_id INT NOT NULL REFERENCES lms_courses(id) ON DELETE CASCADE,
    module_id INT REFERENCES lms_modules(id) ON DELETE SET NULL,
    batch_code VARCHAR(20),
    title VARCHAR(150) NOT NULL,
    instructions TEXT NOT NULL DEFAULT '',
    due_at TIMESTAMPTZ,
    max_marks INT NOT NULL DEFAULT 10,
    allow_files BOOLEAN NOT NULL DEFAULT TRUE,
    allow_late BOOLEAN NOT NULL DEFAULT TRUE,
    published BOOLEAN NOT NULL DEFAULT TRUE,
    created_by_id INT REFERENCES staff_users(id) ON DELETE SET NULL,
    created_by VARCHAR(100),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS assignments_course ON assignments (course_id, batch_code);

CREATE TABLE IF NOT EXISTS assignment_submissions (
    id SERIAL PRIMARY KEY,
    assignment_id INT NOT NULL REFERENCES assignments(id) ON DELETE CASCADE,
    enrollment_id INT NOT NULL REFERENCES lms_enrollments(id) ON DELETE CASCADE,
    answer TEXT NOT NULL DEFAULT '',
    files JSONB NOT NULL DEFAULT '[]'::jsonb,
    submitted_at TIMESTAMPTZ,
    late BOOLEAN NOT NULL DEFAULT FALSE,
    marks NUMERIC(6, 2),
    feedback TEXT,
    graded_by VARCHAR(100),
    graded_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (assignment_id, enrollment_id)
);
`;

const MAX_FILE = 10 * 1024 * 1024;
const MAX_FILES = 5;
// Resolved on use: lms.js and this file import each other
const fileDir = () => path.join(UPLOAD_ROOT, 'assignments');
const isDateTime = (v) => typeof v === 'string' && !Number.isNaN(Date.parse(v));
const TYPES = { pdf: 'application/pdf', jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', zip: 'application/zip', txt: 'text/plain' };

/** File type from its first bytes (the name's extension must agree for Office/ZIP files). */
function detectType(buf, name) {
  const ext = path.extname(name).slice(1).toLowerCase();
  if (buf.subarray(0, 4).toString('latin1') === '%PDF') return 'pdf';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return 'webp';
  if (buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04) return ['docx', 'xlsx', 'pptx'].includes(ext) ? ext : 'zip';
  if (ext === 'txt' && !buf.subarray(0, 4096).includes(0)) return 'txt';
  return null;
}

const cleanName = (n) => String(n || 'file').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').slice(0, 120);

const publicAssignment = (a) => ({
  id: a.id,
  courseId: a.course_id,
  courseTitle: a.course_title ?? null,
  courseTitleBn: a.course_title_bn ?? null,
  moduleId: a.module_id,
  day: a.day_no ?? null,
  batch: a.batch_code,
  title: a.title,
  instructions: a.instructions,
  dueAt: a.due_at,
  maxMarks: a.max_marks,
  allowFiles: a.allow_files,
  allowLate: a.allow_late,
  published: a.published,
  createdBy: a.created_by,
  createdAt: a.created_at,
});

const publicSubmission = (s) =>
  s
    ? {
        id: s.id,
        answer: s.answer,
        files: (s.files || []).map((f) => ({ id: f.id, name: f.name, size: f.size, type: f.type })),
        submittedAt: s.submitted_at,
        late: s.late,
        marks: s.marks === null ? null : Number(s.marks),
        feedback: s.feedback,
        gradedBy: s.graded_by,
        gradedAt: s.graded_at,
        updatedAt: s.updated_at,
      }
    : null;

export function registerAssignmentRoutes(app, { pool, requireTrainer, requireStudent, requireLmsHeader }) {
  const limiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 600, standardHeaders: 'draft-7', legacyHeaders: false, message: { error: 'Too many requests. Please try again later.' } });
  const uploadLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 60, standardHeaders: 'draft-7', legacyHeaders: false, message: { error: 'অনেক বেশি আপলোড। একটু পর আবার চেষ্টা করুন।' } });
  const staff = [limiter, requireTrainer, makeScopeGuard(pool)];
  const base = '/api/lms/admin/assignments';

  const wrap = (fn) => async (req, res) => {
    try {
      await fn(req, res);
    } catch (error) {
      if (error instanceof HttpError) return res.status(error.status).json({ error: error.message });
      if (error?.type === 'entity.too.large') return res.status(413).json({ error: 'ফাইলটি ১০ MB-এর চেয়ে ছোট হতে হবে।' });
      console.error(`Assignments ${req.method} ${req.path} failed:`, error);
      res.status(500).json({ error: 'Server error. Please try again.' });
    }
  };

  const loadAssignment = async (id) => {
    const { rows } = await pool.query(
      `SELECT a.*, c.title AS course_title, c.title_bn AS course_title_bn, m.day_no FROM assignments a
         JOIN lms_courses c ON c.id = a.course_id LEFT JOIN lms_modules m ON m.id = a.module_id WHERE a.id = $1`,
      [Number(id)]
    );
    if (!rows[0]) throw new HttpError(404, 'Assignment not found.');
    return rows[0];
  };

  async function readFields(req, body) {
    const courseId = Number(body?.courseId);
    const course = (await pool.query('SELECT 1 FROM lms_courses WHERE id = $1', [courseId])).rows[0];
    if (!course) throw new HttpError(400, 'Choose a course.');
    const batch = body?.batch ? String(body.batch).trim() : null;
    if (batch && !(await pool.query('SELECT 1 FROM fc_batches WHERE code = $1 AND course_id = $2', [batch, courseId])).rows[0]) {
      throw new HttpError(400, 'Choose a batch of this course.');
    }
    const scope = await staffScope(pool, req);
    // A trainer with only some batches must pick one of them
    if (batch ? !allowsBatch(scope, courseId, batch) : !(allowsCourse(scope, courseId) && (scope === null || scope.get(courseId) === null))) {
      throw new HttpError(403, batch ? 'This batch is not assigned to you.' : 'Choose one of your batches — you do not have every batch of this course.');
    }
    let moduleId = body?.moduleId ? Number(body.moduleId) : null;
    if (moduleId && !(await pool.query('SELECT 1 FROM lms_modules WHERE id = $1 AND course_id = $2', [moduleId, courseId])).rows[0]) moduleId = null;
    const title = String(body?.title ?? '').replace(/\s+/g, ' ').trim().slice(0, 150);
    if (title.length < 2) throw new HttpError(400, 'Enter a title.');
    const maxMarks = Number(body?.maxMarks ?? 10);
    if (!Number.isInteger(maxMarks) || maxMarks < 1 || maxMarks > 1000) throw new HttpError(400, 'Maximum marks must be a whole number from 1 to 1000.');
    return {
      courseId,
      batch,
      moduleId,
      title,
      instructions: String(body?.instructions ?? '').replace(/\r\n/g, '\n').trim().slice(0, 10000),
      dueAt: isDateTime(body?.dueAt) ? new Date(body.dueAt) : null,
      maxMarks,
      allowFiles: body?.allowFiles !== false,
      allowLate: body?.allowLate !== false,
      published: body?.published !== false,
    };
  }

  // ----- staff -----

  // Assignments of a course (optionally one batch), with submission counts
  app.get(base, ...staff, wrap(async (req, res) => {
    const scope = await staffScope(pool, req);
    const courseId = Number(req.query.course);
    if (!Number.isInteger(courseId)) throw new HttpError(400, 'Choose a course.');
    if (!allowsCourse(scope, courseId)) throw new HttpError(403, 'This course is not assigned to you.');
    const batch = req.query.batch ? String(req.query.batch) : null;
    const { rows } = await pool.query(
      `SELECT a.*, m.day_no,
              (SELECT COUNT(*)::int FROM assignment_submissions s JOIN lms_enrollments e ON e.id = s.enrollment_id
                WHERE s.assignment_id = a.id AND s.submitted_at IS NOT NULL AND ($2::text IS NULL OR e.batch = $2)) AS submitted,
              (SELECT COUNT(*)::int FROM assignment_submissions s JOIN lms_enrollments e ON e.id = s.enrollment_id
                WHERE s.assignment_id = a.id AND s.graded_at IS NOT NULL AND ($2::text IS NULL OR e.batch = $2)) AS graded,
              (SELECT COUNT(*)::int FROM lms_enrollments e WHERE e.course_id = a.course_id AND e.status <> 'withdrawn'
                AND (a.batch_code IS NULL OR e.batch = a.batch_code) AND ($2::text IS NULL OR e.batch = $2)) AS students
         FROM assignments a LEFT JOIN lms_modules m ON m.id = a.module_id
        WHERE a.course_id = $1 AND ($2::text IS NULL OR a.batch_code IS NULL OR a.batch_code = $2)
        ORDER BY COALESCE(a.due_at, a.created_at) DESC`,
      [courseId, batch]
    );
    const visible = rows.filter((a) => a.batch_code === null || allowsBatch(scope, courseId, a.batch_code));
    res.json({ assignments: visible.map((a) => ({ ...publicAssignment(a), submitted: a.submitted, graded: a.graded, students: a.students })) });
  }));

  app.post(base, ...staff, wrap(async (req, res) => {
    const f = await readFields(req, req.body);
    const { rows } = await pool.query(
      `INSERT INTO assignments (course_id, module_id, batch_code, title, instructions, due_at, max_marks, allow_files, allow_late, published, created_by_id, created_by)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id`,
      [f.courseId, f.moduleId, f.batch, f.title, f.instructions, f.dueAt, f.maxMarks, f.allowFiles, f.allowLate, f.published, req.staff?.id ?? null, req.staff?.name ?? null]
    );
    res.status(201).json({ id: rows[0].id });
  }));

  app.patch(`${base}/:id`, ...staff, wrap(async (req, res) => {
    const a = await loadAssignment(req.params.id);
    const f = await readFields(req, { ...req.body, courseId: a.course_id });
    await pool.query(
      `UPDATE assignments SET module_id = $2, batch_code = $3, title = $4, instructions = $5, due_at = $6, max_marks = $7,
              allow_files = $8, allow_late = $9, published = $10, updated_at = NOW() WHERE id = $1`,
      [a.id, f.moduleId, f.batch, f.title, f.instructions, f.dueAt, f.maxMarks, f.allowFiles, f.allowLate, f.published]
    );
    res.json({ id: a.id });
  }));

  app.delete(`${base}/:id`, ...staff, wrap(async (req, res) => {
    const a = await loadAssignment(req.params.id);
    const subs = (await pool.query('SELECT id FROM assignment_submissions WHERE assignment_id = $1', [a.id])).rows;
    await pool.query('DELETE FROM assignments WHERE id = $1', [a.id]);
    for (const s of subs) await rm(path.join(fileDir(), String(s.id)), { recursive: true, force: true }).catch(() => {});
    res.json({ deleted: true, submissions: subs.length });
  }));

  // Every student the assignment is for, with their submission (if any)
  app.get(`${base}/:id/submissions`, ...staff, wrap(async (req, res) => {
    const a = await loadAssignment(req.params.id);
    const scope = await staffScope(pool, req);
    const { rows } = await pool.query(
      `SELECT e.id AS enrollment_id, e.batch, st.name, st.phone, s.*
         FROM lms_enrollments e JOIN lms_students st ON st.id = e.student_id
         LEFT JOIN assignment_submissions s ON s.enrollment_id = e.id AND s.assignment_id = $1
        WHERE e.course_id = $2 AND e.status <> 'withdrawn' AND ($3::text IS NULL OR e.batch = $3)
        ORDER BY st.name`,
      [a.id, a.course_id, a.batch_code]
    );
    res.json({
      assignment: publicAssignment(a),
      students: rows
        .filter((r) => allowsBatch(scope, a.course_id, r.batch))
        .map((r) => ({ enrollmentId: r.enrollment_id, name: r.name, phone: r.phone, batch: r.batch, submission: r.id ? publicSubmission(r) : null })),
    });
  }));

  // Grade one submission (marks + feedback)
  app.post(`${base}/:id/submissions/:sid/grade`, ...staff, wrap(async (req, res) => {
    const a = await loadAssignment(req.params.id);
    const s = (await pool.query('SELECT s.*, e.batch FROM assignment_submissions s JOIN lms_enrollments e ON e.id = s.enrollment_id WHERE s.id = $1 AND s.assignment_id = $2', [Number(req.params.sid), a.id])).rows[0];
    if (!s) throw new HttpError(404, 'Submission not found.');
    if (!allowsBatch(await staffScope(pool, req), a.course_id, s.batch)) throw new HttpError(403, 'This batch is not assigned to you.');
    if (!s.submitted_at) throw new HttpError(409, 'The student has not submitted this yet.');
    if (req.body?.marks === null) {
      await pool.query('UPDATE assignment_submissions SET marks = NULL, feedback = NULL, graded_by = NULL, graded_at = NULL, updated_at = NOW() WHERE id = $1', [s.id]);
      return res.json({ graded: false });
    }
    const marks = Number(req.body?.marks);
    if (!Number.isFinite(marks) || marks < 0 || marks > a.max_marks) throw new HttpError(400, `Marks must be between 0 and ${a.max_marks}.`);
    const feedback = String(req.body?.feedback ?? '').trim().slice(0, 3000) || null;
    await pool.query(
      'UPDATE assignment_submissions SET marks = $2, feedback = $3, graded_by = $4, graded_at = NOW(), updated_at = NOW() WHERE id = $1',
      [s.id, Math.round(marks * 100) / 100, feedback, req.staff?.name ?? null]
    );
    res.json({ graded: true });
  }));

  // Download a submitted file
  app.get(`${base}/:id/submissions/:sid/files/:fid`, ...staff, wrap(async (req, res) => {
    const a = await loadAssignment(req.params.id);
    const s = (await pool.query('SELECT s.*, e.batch FROM assignment_submissions s JOIN lms_enrollments e ON e.id = s.enrollment_id WHERE s.id = $1 AND s.assignment_id = $2', [Number(req.params.sid), a.id])).rows[0];
    if (!s || !allowsBatch(await staffScope(pool, req), a.course_id, s.batch)) throw new HttpError(404, 'File not found.');
    sendStoredFile(res, s, req.params.fid);
  }));

  function sendStoredFile(res, submission, fileId) {
    const f = (submission.files || []).find((x) => x.id === fileId);
    if (!f || !/^[\w-]+\.\w+$/.test(f.stored)) throw new HttpError(404, 'File not found.');
    res.setHeader('Content-Type', TYPES[f.type] || 'application/octet-stream');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(f.name)}`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.sendFile(path.join(fileDir(), String(submission.id), f.stored), (err) => {
      if (err && !res.headersSent) res.status(404).json({ error: 'File not found.' });
    });
  }

  // ----- student -----

  /** The student's enrollment for this assignment (it must be for their course and batch). */
  async function studentAssignment(studentId, id) {
    const { rows } = await pool.query(
      `SELECT a.*, c.title AS course_title, c.title_bn AS course_title_bn, m.day_no, e.id AS enrollment_id
         FROM assignments a JOIN lms_courses c ON c.id = a.course_id LEFT JOIN lms_modules m ON m.id = a.module_id
         JOIN lms_enrollments e ON e.course_id = a.course_id AND e.student_id = $1 AND e.status NOT IN ('suspended', 'withdrawn')
              AND (a.batch_code IS NULL OR e.batch = a.batch_code)
        WHERE a.id = $2 AND a.published`,
      [studentId, Number(id)]
    );
    if (!rows[0]) throw new HttpError(404, 'অ্যাসাইনমেন্টটি পাওয়া যায়নি।');
    return rows[0];
  }

  const submissionOf = async (assignmentId, enrollmentId) =>
    (await pool.query('SELECT * FROM assignment_submissions WHERE assignment_id = $1 AND enrollment_id = $2', [assignmentId, enrollmentId])).rows[0] ?? null;

  /** Can the student still change their answer? */
  function editable(a, s) {
    if (s?.graded_at) return { ok: false, why: 'মূল্যায়ন হয়ে গেছে — আর পরিবর্তন করা যাবে না।' };
    if (a.due_at && new Date(a.due_at) < new Date() && !a.allow_late) return { ok: false, why: 'জমার সময় শেষ হয়ে গেছে।' };
    return { ok: true, why: null };
  }

  // All published assignments of the student's running courses
  app.get('/api/lms/me/assignments', requireStudent, wrap(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT a.*, c.title AS course_title, c.title_bn AS course_title_bn, m.day_no, s.submitted_at, s.graded_at, s.marks, s.late, s.updated_at AS draft_at
         FROM assignments a JOIN lms_courses c ON c.id = a.course_id LEFT JOIN lms_modules m ON m.id = a.module_id
         JOIN lms_enrollments e ON e.course_id = a.course_id AND e.student_id = $1 AND e.status NOT IN ('suspended', 'withdrawn')
              AND (a.batch_code IS NULL OR e.batch = a.batch_code)
         LEFT JOIN assignment_submissions s ON s.assignment_id = a.id AND s.enrollment_id = e.id
        WHERE a.published
        ORDER BY (s.submitted_at IS NOT NULL), a.due_at NULLS LAST, a.created_at DESC`,
      [req.student.id]
    );
    res.json({
      assignments: rows.map((a) => ({
        ...publicAssignment(a),
        status: a.graded_at ? 'graded' : a.submitted_at ? 'submitted' : a.draft_at ? 'draft' : 'todo',
        late: a.late,
        marks: a.marks === null ? null : Number(a.marks),
      })),
    });
  }));

  app.get('/api/lms/me/assignments/:id', requireStudent, wrap(async (req, res) => {
    const a = await studentAssignment(req.student.id, req.params.id);
    const s = await submissionOf(a.id, a.enrollment_id);
    res.json({ assignment: publicAssignment(a), submission: publicSubmission(s), editable: editable(a, s) });
  }));

  /** Draft row for uploads before submitting. */
  async function ensureSubmission(a) {
    const { rows } = await pool.query(
      `INSERT INTO assignment_submissions (assignment_id, enrollment_id) VALUES ($1, $2)
       ON CONFLICT (assignment_id, enrollment_id) DO UPDATE SET updated_at = assignment_submissions.updated_at RETURNING *`,
      [a.id, a.enrollment_id]
    );
    return rows[0];
  }

  // Save the answer; with submit: true, hand it in (again, until it is graded)
  app.put('/api/lms/me/assignments/:id', requireStudent, requireLmsHeader, wrap(async (req, res) => {
    const a = await studentAssignment(req.student.id, req.params.id);
    const current = await submissionOf(a.id, a.enrollment_id);
    const can = editable(a, current);
    if (!can.ok) throw new HttpError(409, can.why);
    const answer = String(req.body?.answer ?? '').replace(/\r\n/g, '\n').slice(0, 20000);
    const s = await ensureSubmission(a);
    const submit = req.body?.submit === true;
    if (submit && !answer.trim() && !(s.files || []).length) throw new HttpError(400, 'উত্তর লিখুন অথবা ফাইল যুক্ত করুন।');
    const late = submit && a.due_at ? new Date() > new Date(a.due_at) : s.late;
    await pool.query(
      `UPDATE assignment_submissions SET answer = $2, submitted_at = CASE WHEN $3 THEN NOW() ELSE submitted_at END, late = $4, updated_at = NOW() WHERE id = $1`,
      [s.id, answer, submit, late]
    );
    res.json({ submission: publicSubmission(await submissionOf(a.id, a.enrollment_id)) });
  }));

  // Attach one file (raw body; name in X-File-Name)
  app.post('/api/lms/me/assignments/:id/files', requireStudent, requireLmsHeader, uploadLimiter, express.raw({ type: () => true, limit: MAX_FILE }), wrap(async (req, res) => {
    const a = await studentAssignment(req.student.id, req.params.id);
    if (!a.allow_files) throw new HttpError(400, 'এই অ্যাসাইনমেন্টে ফাইল জমা দেওয়া যায় না।');
    const current = await submissionOf(a.id, a.enrollment_id);
    const can = editable(a, current);
    if (!can.ok) throw new HttpError(409, can.why);
    const buf = req.body;
    if (!Buffer.isBuffer(buf) || buf.length < 4) throw new HttpError(400, 'একটি ফাইল বেছে নিন।');
    let name;
    try {
      name = cleanName(decodeURIComponent(String(req.get('x-file-name') || 'file')));
    } catch {
      name = 'file';
    }
    const type = detectType(buf, name);
    if (!type) throw new HttpError(400, 'PDF, ছবি (JPG/PNG/WebP), Word/Excel/PowerPoint, ZIP বা TXT ফাইল দিন।');
    const s = await ensureSubmission(a);
    if ((s.files || []).length >= MAX_FILES) throw new HttpError(400, `সর্বোচ্চ ${MAX_FILES}টি ফাইল যুক্ত করা যায়।`);
    const id = crypto.randomUUID();
    const stored = `${id}.${type}`;
    await mkdir(path.join(fileDir(), String(s.id)), { recursive: true });
    await writeFile(path.join(fileDir(), String(s.id), stored), buf);
    const file = { id, name, stored, size: buf.length, type };
    await pool.query(`UPDATE assignment_submissions SET files = files || $2::jsonb, updated_at = NOW() WHERE id = $1`, [s.id, JSON.stringify([file])]);
    res.status(201).json({ submission: publicSubmission(await submissionOf(a.id, a.enrollment_id)) });
  }));

  app.delete('/api/lms/me/assignments/:id/files/:fid', requireStudent, requireLmsHeader, wrap(async (req, res) => {
    const a = await studentAssignment(req.student.id, req.params.id);
    const s = await submissionOf(a.id, a.enrollment_id);
    const can = editable(a, s);
    if (!can.ok) throw new HttpError(409, can.why);
    const f = (s?.files || []).find((x) => x.id === req.params.fid);
    if (!f) throw new HttpError(404, 'ফাইলটি পাওয়া যায়নি।');
    await pool.query(`UPDATE assignment_submissions SET files = (SELECT COALESCE(jsonb_agg(x), '[]'::jsonb) FROM jsonb_array_elements(files) x WHERE x->>'id' <> $2), updated_at = NOW() WHERE id = $1`, [s.id, f.id]);
    await rm(path.join(fileDir(), String(s.id), f.stored), { force: true });
    res.json({ submission: publicSubmission(await submissionOf(a.id, a.enrollment_id)) });
  }));

  app.get('/api/lms/me/assignments/:id/files/:fid', requireStudent, wrap(async (req, res) => {
    const a = await studentAssignment(req.student.id, req.params.id);
    const s = await submissionOf(a.id, a.enrollment_id);
    if (!s) throw new HttpError(404, 'ফাইলটি পাওয়া যায়নি।');
    sendStoredFile(res, s, req.params.fid);
  }));
}

/** Open assignments count for the student dashboard. */
export async function studentAssignmentSummary(pool, studentId) {
  const { rows } = await pool.query(
    `SELECT a.id, a.title, a.due_at, c.title_bn AS course_title_bn, s.submitted_at, s.graded_at
       FROM assignments a JOIN lms_courses c ON c.id = a.course_id
       JOIN lms_enrollments e ON e.course_id = a.course_id AND e.student_id = $1 AND e.status NOT IN ('suspended', 'withdrawn')
            AND (a.batch_code IS NULL OR e.batch = a.batch_code)
       LEFT JOIN assignment_submissions s ON s.assignment_id = a.id AND s.enrollment_id = e.id
      WHERE a.published ORDER BY a.due_at NULLS LAST`,
    [studentId]
  );
  const todo = rows.filter((r) => !r.submitted_at);
  return {
    todo: todo.length,
    graded: rows.filter((r) => r.graded_at).length,
    next: todo.slice(0, 3).map((r) => ({ id: r.id, title: r.title, dueAt: r.due_at, courseTitleBn: r.course_title_bn })),
  };
}
