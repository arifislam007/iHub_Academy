// Learning Management System (LMS) for enrolled students.
//
// Students: log in with their registration mobile number + an admin-issued PIN,
// take each day's quiz (MCQ only, server-timed, one attempt) and see their results.
// Staff (admin key): enroll admitted students, issue PINs, open days and quiz windows,
// review results and approve completion, which issues the certificate through the
// existing certificate module (fc_certificates), so the public verify link works.
//
// Course content lives in content/<slug>.json, built from the course folder by
// scripts/build-course-json.py. It is loaded on startup; questions upsert by code.
import crypto from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import { mkdir, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import rateLimit from 'express-rate-limit';
import { FC_CONFIG, normalizePhone, regNo, issueCertificate, issueEnrollmentCertificate, CertificateError, todayInDhaka, siteUrl } from './freeCourse.js';
import { sha256, hashSecret, checkSecret, readCookie, makeCookie, HttpError } from './authUtil.js';
import { courseCurrentBatch, courseBatch } from './batches.js';
import { cleanEmail, maskEmail, sendMail, enrolledMail, pinByStaffMail, portalUrl } from './mailer.js';
import { makeScopeGuard, staffScope, filterBatches } from './access.js';
import { upcomingClasses } from './routine.js';
import { attendanceByEnrollment, studentAttendance } from './attendance.js';
import { studentNoticeSummary } from './notices.js';
import { studentAssignmentSummary } from './assignments.js';

export const LMS_RULES = {
  courseFiles: ['basic-computer-7d.json'],
  daily: { questions: 10, minutes: 10 },
  final: { questions: 40, minutes: 40 },
  difficultyMix: { easy: 0.5, medium: 0.3, hard: 0.2 },
  // Seconds after the deadline in which a submit still counts (slow mobile networks)
  graceSeconds: 30,
  sessionDays: 30,
  maxFailedLogins: 5,
  lockMinutes: 15,
  // Final marks breakdown (out of 100). Only the quiz parts are computed here for now.
  marks: { dailyQuizzes: 20, finalExam: 40 },
};

const COOKIE = 'lms_sid';
const COOKIE_PATH = '/api/lms';

export const LMS_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS lms_courses (
    id SERIAL PRIMARY KEY,
    slug VARCHAR(60) NOT NULL UNIQUE,
    title VARCHAR(150) NOT NULL,
    title_bn VARCHAR(150) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS lms_modules (
    id SERIAL PRIMARY KEY,
    course_id INT NOT NULL REFERENCES lms_courses(id) ON DELETE CASCADE,
    day_no INT NOT NULL,
    title_bn VARCHAR(200) NOT NULL,
    title_en VARCHAR(200) NOT NULL,
    quiz_kind VARCHAR(10) NOT NULL DEFAULT 'daily',
    quiz_questions INT NOT NULL,
    quiz_minutes INT NOT NULL,
    UNIQUE (course_id, day_no)
);

CREATE TABLE IF NOT EXISTS lms_questions (
    id SERIAL PRIMARY KEY,
    course_id INT NOT NULL REFERENCES lms_courses(id) ON DELETE CASCADE,
    code VARCHAR(30) NOT NULL,
    day_no INT NOT NULL,
    section VARCHAR(10),
    difficulty VARCHAR(10) NOT NULL,
    qtype VARCHAR(10) NOT NULL,
    marks INT NOT NULL DEFAULT 1,
    prompt TEXT NOT NULL,
    options JSONB,
    correct_index INT,
    model_answer TEXT,
    active BOOLEAN NOT NULL DEFAULT TRUE,
    UNIQUE (course_id, code)
);

CREATE TABLE IF NOT EXISTS lms_students (
    id SERIAL PRIMARY KEY,
    phone VARCHAR(11) NOT NULL UNIQUE,
    name VARCHAR(100) NOT NULL,
    pin_hash VARCHAR(200),
    failed_logins INT NOT NULL DEFAULT 0,
    locked_until TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS lms_enrollments (
    id SERIAL PRIMARY KEY,
    student_id INT NOT NULL REFERENCES lms_students(id) ON DELETE CASCADE,
    course_id INT NOT NULL REFERENCES lms_courses(id) ON DELETE CASCADE,
    registration_id INT UNIQUE REFERENCES fc_registrations(id) ON DELETE SET NULL,
    batch VARCHAR(20) NOT NULL,
    status VARCHAR(12) NOT NULL DEFAULT 'active',
    approved_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (student_id, course_id, batch)
);

CREATE TABLE IF NOT EXISTS lms_sessions (
    token_hash CHAR(64) PRIMARY KEY,
    student_id INT NOT NULL REFERENCES lms_students(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_lms_sessions_student ON lms_sessions(student_id);

-- Per-batch timetable: which days are open and when each quiz can be started
CREATE TABLE IF NOT EXISTS lms_schedule (
    batch VARCHAR(20) NOT NULL,
    module_id INT NOT NULL REFERENCES lms_modules(id) ON DELETE CASCADE,
    unlocked BOOLEAN NOT NULL DEFAULT FALSE,
    quiz_opens_at TIMESTAMPTZ,
    quiz_closes_at TIMESTAMPTZ,
    PRIMARY KEY (batch, module_id)
);

-- One attempt per student per quiz. items = served questions with their option order;
-- answers = { questionId: originalOptionIndex }. Correct answers never leave the server.
CREATE TABLE IF NOT EXISTS lms_attempts (
    id SERIAL PRIMARY KEY,
    enrollment_id INT NOT NULL REFERENCES lms_enrollments(id) ON DELETE CASCADE,
    module_id INT NOT NULL REFERENCES lms_modules(id) ON DELETE CASCADE,
    kind VARCHAR(10) NOT NULL,
    items JSONB NOT NULL,
    answers JSONB NOT NULL DEFAULT '{}'::jsonb,
    started_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deadline_at TIMESTAMPTZ NOT NULL,
    submitted_at TIMESTAMPTZ,
    auto_submitted BOOLEAN NOT NULL DEFAULT FALSE,
    score INT,
    max_score INT NOT NULL,
    tab_switches INT NOT NULL DEFAULT 0,
    UNIQUE (enrollment_id, module_id)
);

-- Added for class materials (slides, guided lab, practice). Additive only: existing rows are kept.
ALTER TABLE lms_modules ADD COLUMN IF NOT EXISTS content JSONB;
ALTER TABLE lms_modules ADD COLUMN IF NOT EXISTS slide_count INT NOT NULL DEFAULT 0;
ALTER TABLE lms_enrollments ADD COLUMN IF NOT EXISTS approved_by VARCHAR(100);

-- Slides replaced by a trainer upload (NULL = the built-in slides from backend/content)
ALTER TABLE lms_modules ADD COLUMN IF NOT EXISTS slides_dir VARCHAR(80);
ALTER TABLE lms_modules ADD COLUMN IF NOT EXISTS slides_uploaded_by VARCHAR(100);
ALTER TABLE lms_modules ADD COLUMN IF NOT EXISTS slides_uploaded_at TIMESTAMPTZ;

-- Extra files for a day (handouts, worksheets, sample files) uploaded by staff
CREATE TABLE IF NOT EXISTS lms_resources (
    id SERIAL PRIMARY KEY,
    module_id INT NOT NULL REFERENCES lms_modules(id) ON DELETE CASCADE,
    title VARCHAR(150) NOT NULL,
    file_name VARCHAR(200) NOT NULL,
    stored_name VARCHAR(80) NOT NULL UNIQUE,
    mime VARCHAR(120) NOT NULL,
    size_bytes INT NOT NULL,
    audience VARCHAR(10) NOT NULL DEFAULT 'students',
    uploaded_by VARCHAR(100),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_lms_resources_module ON lms_resources(module_id);

-- YouTube videos for a day (stored as the 11-character video ID, never as HTML)
CREATE TABLE IF NOT EXISTS lms_videos (
    id SERIAL PRIMARY KEY,
    module_id INT NOT NULL REFERENCES lms_modules(id) ON DELETE CASCADE,
    youtube_id VARCHAR(11) NOT NULL,
    title VARCHAR(200) NOT NULL,
    description VARCHAR(500),
    kind VARCHAR(12) NOT NULL DEFAULT 'lecture',
    audience VARCHAR(10) NOT NULL DEFAULT 'students',
    hidden BOOLEAN NOT NULL DEFAULT FALSE,
    position INT NOT NULL DEFAULT 0,
    added_by VARCHAR(100),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_lms_videos_module ON lms_videos(module_id, position);

-- What a student has viewed/ticked in a day: 'slides', 'lab1.3' (guide step), 'task2', 'self4' (yes/more)
CREATE TABLE IF NOT EXISTS lms_progress (
    enrollment_id INT NOT NULL REFERENCES lms_enrollments(id) ON DELETE CASCADE,
    module_id INT NOT NULL REFERENCES lms_modules(id) ON DELETE CASCADE,
    item_key VARCHAR(20) NOT NULL,
    value VARCHAR(10) NOT NULL DEFAULT 'done',
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (enrollment_id, module_id, item_key)
);

-- Courses made in the staff portal (source 'custom') next to the ones loaded from backend/content ('builtin').
-- Draft courses are hidden from students. quiz_kind 'none' = a day without a quiz.
ALTER TABLE lms_courses ADD COLUMN IF NOT EXISTS description VARCHAR(500);
ALTER TABLE lms_courses ADD COLUMN IF NOT EXISTS status VARCHAR(10) NOT NULL DEFAULT 'published';
ALTER TABLE lms_courses ADD COLUMN IF NOT EXISTS source VARCHAR(10) NOT NULL DEFAULT 'custom';
ALTER TABLE lms_courses ADD COLUMN IF NOT EXISTS created_by VARCHAR(100);
ALTER TABLE lms_courses ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();
ALTER TABLE lms_modules ADD COLUMN IF NOT EXISTS content_updated_by VARCHAR(100);
ALTER TABLE lms_modules ADD COLUMN IF NOT EXISTS content_updated_at TIMESTAMPTZ;

-- Withdrawn from a course by an admin (status 'withdrawn'): no access, left out of class lists, marks kept
ALTER TABLE lms_enrollments ADD COLUMN IF NOT EXISTS withdrawn_at TIMESTAMPTZ;
ALTER TABLE lms_enrollments ADD COLUMN IF NOT EXISTS withdrawn_by VARCHAR(100);
ALTER TABLE lms_enrollments ADD COLUMN IF NOT EXISTS withdraw_reason VARCHAR(300);

-- Student accounts: email login, profile picture, PIN sent by email (old PIN works until the new one is used)
ALTER TABLE lms_students ADD COLUMN IF NOT EXISTS email VARCHAR(254);
ALTER TABLE lms_students ADD COLUMN IF NOT EXISTS photo_file VARCHAR(80);
ALTER TABLE lms_students ADD COLUMN IF NOT EXISTS pending_pin_hash VARCHAR(200);
ALTER TABLE lms_students ADD COLUMN IF NOT EXISTS pending_pin_expires TIMESTAMPTZ;
ALTER TABLE lms_students ADD COLUMN IF NOT EXISTS signed_up_at TIMESTAMPTZ;
CREATE UNIQUE INDEX IF NOT EXISTS lms_students_email_key ON lms_students (lower(email)) WHERE email IS NOT NULL;
ALTER TABLE fc_registrations ADD COLUMN IF NOT EXISTS email VARCHAR(254);
`;

// ---------- helpers ----------

function shuffle(list) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i -= 1) {
    const j = crypto.randomInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function generatePin() {
  return String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
}

const hashPin = (pin) => hashSecret(pin);
const checkPin = (pin, stored) => checkSecret(pin, stored);
const sessionCookie = (req, token, maxAge) => makeCookie(req, { name: COOKIE, value: token, path: COOKIE_PATH, maxAge });

const toBn = (n) => String(n).replace(/\d/g, (d) => '০১২৩৪৫৬৭৮৯'[Number(d)]);

const maskPhone = (p) => (p ? `${p.slice(0, 3)}****${p.slice(-4)}` : '');

/** Pick `count` questions keeping the easy/medium/hard mix, filling gaps from what is left. */
export function pickQuestions(pool, count, mix = LMS_RULES.difficultyMix) {
  const want = Math.min(count, pool.length);
  const levels = Object.keys(mix);
  const quotas = Object.fromEntries(levels.map((l) => [l, Math.floor(want * mix[l])]));
  // Hand out the rounding remainder by largest fraction (ties: easier level first),
  // so 6 questions become 3/2/1 rather than 4/1/1
  let left = want - Object.values(quotas).reduce((a, b) => a + b, 0);
  const byFraction = [...levels].sort((a, b) => (want * mix[b]) % 1 - (want * mix[a]) % 1);
  for (const l of byFraction) if (left > 0) { quotas[l] += 1; left -= 1; }

  const chosen = [];
  const rest = [];
  for (const l of levels) {
    const bucket = shuffle(pool.filter((q) => q.difficulty === l));
    chosen.push(...bucket.slice(0, quotas[l]));
    rest.push(...bucket.slice(quotas[l]));
  }
  rest.push(...pool.filter((q) => !levels.includes(q.difficulty)));
  chosen.push(...shuffle(rest).slice(0, want - chosen.length));
  return shuffle(chosen);
}

/** Spread `count` questions over the days as evenly as possible (extra ones go to random days). */
export function spreadOverDays(byDay, count) {
  const days = Object.keys(byDay).map(Number).sort((a, b) => a - b);
  const base = Math.floor(count / days.length);
  const extra = new Set(shuffle(days).slice(0, count - base * days.length));
  const picked = [];
  for (const d of days) picked.push(...pickQuestions(byDay[d], base + (extra.has(d) ? 1 : 0)));
  return shuffle(picked);
}

// ---------- class materials ----------

const slidePath = (slug, day, n) => new URL(`./content/slides/${slug}/day${day}/${String(n).padStart(2, '0')}.jpg`, import.meta.url);

// Trainer uploads (slides PDF → images, handouts). A Docker volume in production.
export const UPLOAD_ROOT = process.env.LMS_UPLOAD_DIR || fileURLToPath(new URL('./uploads/', import.meta.url));
const run = promisify(execFile);
const MAX_SLIDES_PDF = 60 * 1024 * 1024;
const MAX_RESOURCE = 50 * 1024 * 1024;
const MAX_PDF_PAGES = 150;

// Only document/image types are accepted, and always served as downloads (never rendered as a page)
export const RESOURCE_TYPES = {
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  ppt: 'application/vnd.ms-powerpoint',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  zip: 'application/zip',
  txt: 'text/plain; charset=utf-8',
};

/** The image file for slide n of a day: the uploaded set if there is one, else the built-in slides. */
function moduleSlideFile(slug, m, n) {
  const name = `${String(n).padStart(2, '0')}.jpg`;
  return m.slides_dir ? path.join(UPLOAD_ROOT, m.slides_dir, name) : fileURLToPath(slidePath(slug, m.day_no, n));
}

function attachmentHeader(fileName) {
  const ascii = fileName.replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '');
  return `attachment; filename="${ascii || 'download'}"; filename*=UTF-8''${encodeURIComponent(fileName)}`;
}

const publicResource = (r) => ({
  id: r.id, title: r.title, fileName: r.file_name, size: r.size_bytes, audience: r.audience,
  uploadedBy: r.uploaded_by, createdAt: r.created_at, ext: path.extname(r.file_name).slice(1).toLowerCase(),
});

/** Trust the JSON count only if the slide images are really there (e.g. not copied to the server). */
function slideCount(slug, day, claimed) {
  let n = 0;
  while (n < (claimed || 0) && existsSync(slidePath(slug, day, n + 1))) n += 1;
  return n;
}

/**
 * Everything a student can tick in a day, and the values each item accepts.
 * Self-check answers (yes / needs practice) are saved but do not count towards completion.
 */
export function progressItems(content, slides, videoIds = []) {
  const items = new Map();
  if (slides > 0) items.set('slides', ['done']);
  for (const id of videoIds) items.set(`video${id}`, ['done']);
  (content?.guide?.labs || []).forEach((lab, i) => lab.steps.forEach((_, j) => items.set(`lab${i + 1}.${j + 1}`, ['done'])));
  (content?.practice?.tasks || []).forEach((_, i) => items.set(`task${i + 1}`, ['done']));
  (content?.practice?.selfCheck || []).forEach((_, i) => items.set(`self${i + 1}`, ['yes', 'more']));
  return items;
}

export function progressTotal(content, slides, videoIds = []) {
  return [...progressItems(content, slides, videoIds).keys()].filter((k) => !k.startsWith('self')).length;
}

/** Ticked items that still count (ignores self-check answers and videos that were removed or hidden). */
export function countDone(keys, items) {
  let n = 0;
  for (const k of keys) if (!k.startsWith('self') && items.has(k)) n += 1;
  return n;
}

/** Videos students can see, per day: Map(moduleId -> [videoId, …]) */
export async function studentVideoIds(db, moduleIds) {
  const map = new Map(moduleIds.map((id) => [id, []]));
  if (!moduleIds.length) return map;
  const { rows } = await db.query(
    `SELECT id, module_id FROM lms_videos WHERE module_id = ANY($1) AND audience = 'students' AND NOT hidden ORDER BY position, id`,
    [moduleIds]
  );
  for (const r of rows) map.get(r.module_id)?.push(r.id);
  return map;
}

// ---------- YouTube ----------

export const VIDEO_KINDS = ['lecture', 'demo', 'practice', 'extra'];

/** Video ID from any common YouTube link (watch, youtu.be, shorts, live, embed, nocookie) or a bare ID. */
export function youtubeId(input) {
  const s = String(input || '').trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(s)) return s;
  let url;
  try {
    url = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^(www\.|m\.|music\.)/, '');
  let id = null;
  if (host === 'youtu.be') id = url.pathname.split('/')[1];
  else if (['youtube.com', 'youtube-nocookie.com'].includes(host)) {
    id = url.searchParams.get('v');
    const m = url.pathname.match(/^\/(?:embed|shorts|live|v)\/([^/?#]+)/);
    if (!id && m) id = m[1];
  }
  return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
}

/**
 * Title/channel from YouTube's public oEmbed (no API key). Returns null when YouTube cannot be
 * reached; throws when YouTube says the video is private, removed or not embeddable.
 */
async function youtubeInfo(id) {
  let res;
  try {
    res = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}`, {
      signal: AbortSignal.timeout(6000),
    });
  } catch {
    return null;
  }
  if (res.status === 401 || res.status === 403) {
    throw new HttpError(400, 'This video cannot be played inside the portal (it is private or embedding is turned off). On YouTube set it to Unlisted or Public and allow embedding.');
  }
  if (res.status === 404 || res.status === 400) throw new HttpError(400, 'YouTube could not find this video. Check the link.');
  if (!res.ok) return null;
  const data = await res.json().catch(() => null);
  return data ? { title: String(data.title || '').slice(0, 200), channel: String(data.author_name || '').slice(0, 100) } : null;
}

const publicVideo = (v, staff = false) => ({
  id: v.id,
  youtubeId: v.youtube_id,
  title: v.title,
  description: v.description || '',
  kind: v.kind,
  ...(staff ? { audience: v.audience, hidden: v.hidden, position: v.position, addedBy: v.added_by, createdAt: v.created_at } : {}),
});

// ---------- content seeding ----------

export async function seedLmsContent(pool) {
  const courses = [];
  for (const file of LMS_RULES.courseFiles) {
    const data = JSON.parse(readFileSync(new URL(`./content/${file}`, import.meta.url), 'utf8'));
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query(
        `INSERT INTO lms_courses (slug, title, title_bn, source, status) VALUES ($1, $2, $3, 'builtin', 'published')
         ON CONFLICT (slug) DO UPDATE SET title = EXCLUDED.title, title_bn = EXCLUDED.title_bn, source = 'builtin'
         RETURNING id`,
        [data.slug, data.title, data.titleBn]
      );
      const courseId = rows[0].id;
      const lastDay = Math.max(...data.modules.map((m) => m.day));
      for (const m of data.modules) {
        const isFinal = m.day === lastDay;
        const rule = isFinal ? LMS_RULES.final : LMS_RULES.daily;
        // Quiz size/time are set on first insert only, so later changes in the database stick
        await client.query(
          `INSERT INTO lms_modules (course_id, day_no, title_bn, title_en, quiz_kind, quiz_questions, quiz_minutes, content, slide_count)
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
           ON CONFLICT (course_id, day_no) DO UPDATE SET title_bn = EXCLUDED.title_bn, title_en = EXCLUDED.title_en,
                content = EXCLUDED.content,
                slide_count = CASE WHEN lms_modules.slides_dir IS NULL THEN EXCLUDED.slide_count ELSE lms_modules.slide_count END`,
          [
            courseId, m.day, m.titleBn, m.titleEn, isFinal ? 'final' : 'daily', rule.questions, rule.minutes,
            JSON.stringify({ guide: m.guide ?? null, practice: m.practice ?? null }), slideCount(data.slug, m.day, m.slides),
          ]
        );
      }
      for (const q of data.questions) {
        await client.query(
          `INSERT INTO lms_questions
                  (course_id, code, day_no, section, difficulty, qtype, marks, prompt, options, correct_index, model_answer, active)
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, TRUE)
           ON CONFLICT (course_id, code) DO UPDATE SET
                day_no = EXCLUDED.day_no, section = EXCLUDED.section, difficulty = EXCLUDED.difficulty,
                qtype = EXCLUDED.qtype, marks = EXCLUDED.marks, prompt = EXCLUDED.prompt, options = EXCLUDED.options,
                correct_index = EXCLUDED.correct_index, model_answer = EXCLUDED.model_answer, active = TRUE`,
          [
            courseId, q.code, q.day, q.section || null, q.difficulty, q.type, q.marks, q.prompt,
            q.options ? JSON.stringify(q.options) : null, q.correct ?? null, q.modelAnswer ?? null,
          ]
        );
      }
      // Questions removed from the bank stop being served (old attempts keep working)
      await client.query('UPDATE lms_questions SET active = FALSE WHERE course_id = $1 AND NOT (code = ANY($2))', [
        courseId,
        data.questions.map((q) => q.code),
      ]);
      await client.query('COMMIT');
      courses.push({ id: courseId, slug: data.slug, questions: data.questions.length });
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }
  return courses;
}

// ---------- quiz logic ----------

/** Grade attempts whose time ran out without a submit. Optional filter: only these enrollments. */
async function finalizeExpired(pool, enrollmentIds = null) {
  const { rows } = await pool.query(
    `SELECT id FROM lms_attempts
      WHERE submitted_at IS NULL AND deadline_at < NOW() - make_interval(secs => $1)
        AND ($2::int[] IS NULL OR enrollment_id = ANY($2))`,
    [LMS_RULES.graceSeconds, enrollmentIds]
  );
  for (const { id } of rows) await gradeAttempt(pool, id, { auto: true });
}

/** Score an attempt from its saved answers and mark it submitted (idempotent). */
async function gradeAttempt(pool, attemptId, { auto = false } = {}) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query('SELECT * FROM lms_attempts WHERE id = $1 FOR UPDATE', [attemptId]);
    const attempt = rows[0];
    if (!attempt || attempt.submitted_at) {
      await client.query('COMMIT');
      return attempt;
    }
    const ids = attempt.items.map((it) => it.q);
    const qs = await client.query('SELECT id, correct_index, marks FROM lms_questions WHERE id = ANY($1)', [ids]);
    const byId = new Map(qs.rows.map((q) => [q.id, q]));
    let score = 0;
    for (const id of ids) {
      const q = byId.get(id);
      if (q && attempt.answers[id] === q.correct_index) score += q.marks;
    }
    const updated = await client.query(
      `UPDATE lms_attempts SET submitted_at = NOW(), score = $2, auto_submitted = $3 WHERE id = $1 RETURNING *`,
      [attemptId, score, auto]
    );
    await client.query('COMMIT');
    return updated.rows[0];
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

function quizState(module, schedule, attempt, now = new Date()) {
  if (!schedule?.unlocked) return 'locked';
  if (module.quiz_kind === 'none') return 'none';
  if (attempt?.submitted_at) return 'submitted';
  if (attempt) return 'in_progress';
  const opens = schedule.quiz_opens_at ? new Date(schedule.quiz_opens_at) : null;
  const closes = schedule.quiz_closes_at ? new Date(schedule.quiz_closes_at) : null;
  if (!opens || now < opens) return 'not_open';
  if (closes && now >= closes) return 'missed';
  return 'open';
}

/** Attempt as the student sees it: questions with options in their shuffled order, no answers. */
async function attemptPayload(pool, attempt) {
  const ids = attempt.items.map((it) => it.q);
  const { rows } = await pool.query('SELECT id, prompt, options FROM lms_questions WHERE id = ANY($1)', [ids]);
  const byId = new Map(rows.map((q) => [q.id, q]));
  const answers = {};
  const questions = attempt.items.map((it) => {
    const q = byId.get(it.q);
    const chosen = attempt.answers[it.q];
    if (chosen !== undefined) answers[it.q] = it.order.indexOf(chosen);
    return { id: it.q, prompt: q.prompt, options: it.order.map((i) => q.options[i]) };
  });
  return {
    id: attempt.id,
    kind: attempt.kind,
    moduleId: attempt.module_id,
    startedAt: attempt.started_at,
    deadlineAt: attempt.deadline_at,
    serverNow: new Date().toISOString(),
    questions,
    answers,
  };
}

/** Result after submit: score plus right/wrong per question. Correct options are shown once the quiz window has closed. */
async function resultPayload(pool, attempt, schedule) {
  const ids = attempt.items.map((it) => it.q);
  const { rows } = await pool.query('SELECT id, prompt, options, correct_index FROM lms_questions WHERE id = ANY($1)', [ids]);
  const byId = new Map(rows.map((q) => [q.id, q]));
  const reveal = Boolean(schedule?.quiz_closes_at && new Date() >= new Date(schedule.quiz_closes_at));
  const review = attempt.items.map((it) => {
    const q = byId.get(it.q);
    const chosen = attempt.answers[it.q];
    return {
      prompt: q.prompt,
      options: it.order.map((i) => q.options[i]),
      chosen: chosen === undefined ? null : it.order.indexOf(chosen),
      isCorrect: chosen === q.correct_index,
      correct: reveal ? it.order.indexOf(q.correct_index) : null,
    };
  });
  return {
    id: attempt.id,
    kind: attempt.kind,
    moduleId: attempt.module_id,
    score: attempt.score,
    maxScore: attempt.max_score,
    submittedAt: attempt.submitted_at,
    autoSubmitted: attempt.auto_submitted,
    answersRevealed: reveal,
    revealAt: schedule?.quiz_closes_at ?? null,
    review,
  };
}

/** Course page data for one enrollment: days, quiz states, marks so far, certificate. */
async function enrollmentOverview(pool, enrollment) {
  await finalizeExpired(pool, [enrollment.id]);
  const [mods, attempts, cert] = await Promise.all([
    pool.query(
      `SELECT m.*, s.unlocked, s.quiz_opens_at, s.quiz_closes_at
         FROM lms_modules m
         LEFT JOIN lms_schedule s ON s.module_id = m.id AND s.batch = $2
        WHERE m.course_id = $1 ORDER BY m.day_no`,
      [enrollment.course_id, enrollment.batch]
    ),
    pool.query('SELECT * FROM lms_attempts WHERE enrollment_id = $1', [enrollment.id]),
    enrollment.registration_id
      ? pool.query('SELECT certificate_no, revoked FROM fc_certificates WHERE registration_id = $1', [enrollment.registration_id])
      : pool.query('SELECT certificate_no, revoked FROM fc_certificates WHERE enrollment_id = $1', [enrollment.id]),
  ]);
  const [progress, videos] = await Promise.all([
    pool.query('SELECT module_id, item_key FROM lms_progress WHERE enrollment_id = $1', [enrollment.id]),
    studentVideoIds(pool, mods.rows.map((m) => m.id)),
  ]);
  const keysByModule = new Map();
  for (const r of progress.rows) (keysByModule.get(r.module_id) || keysByModule.set(r.module_id, []).get(r.module_id)).push(r.item_key);
  const byModule = new Map(attempts.rows.map((a) => [a.module_id, a]));
  const now = new Date();
  let dailyScore = 0;
  let dailyMax = 0;
  let finalScore = null;
  let finalMax = 0;
  const modules = mods.rows.map((m) => {
    const a = byModule.get(m.id);
    const state = quizState(m, m, a, now);
    if (m.quiz_kind === 'final') {
      finalMax = m.quiz_questions;
      if (a?.submitted_at) finalScore = a.score;
    } else if (m.quiz_kind === 'daily') {
      dailyMax += m.quiz_questions;
      if (a?.submitted_at) dailyScore += a.score;
    }
    return {
      id: m.id,
      day: m.day_no,
      titleBn: m.title_bn,
      titleEn: m.title_en,
      topics: m.topics ? m.topics.split(',').map((t) => t.trim()).filter(Boolean) : [],
      unlocked: Boolean(m.unlocked),
      slides: m.slide_count,
      videos: videos.get(m.id)?.length || 0,
      progress: (() => {
        const items = progressItems(m.content, m.slide_count, videos.get(m.id));
        return { done: countDone(keysByModule.get(m.id) || [], items), total: progressTotal(m.content, m.slide_count, videos.get(m.id)) };
      })(),
      quiz: {
        kind: m.quiz_kind,
        questions: m.quiz_questions,
        minutes: m.quiz_minutes,
        state,
        opensAt: m.quiz_opens_at,
        closesAt: m.quiz_closes_at,
        attemptId: a?.id ?? null,
        score: a?.submitted_at ? a.score : null,
        maxScore: a?.max_score ?? m.quiz_questions,
      },
    };
  });
  const c = cert.rows[0];
  // Whole-course progress: lesson items ticked plus quizzes handed in
  const itemsDone = modules.reduce((n, m) => n + m.progress.done, 0);
  const itemsTotal = modules.reduce((n, m) => n + m.progress.total, 0);
  const quizzesTotal = modules.filter((m) => m.quiz.questions > 0 && m.quiz.kind !== 'none').length;
  const quizzesDone = modules.filter((m) => m.quiz.score !== null).length;
  const parts = itemsTotal + quizzesTotal;
  return {
    enrollmentId: enrollment.id,
    summary: {
      itemsDone,
      itemsTotal,
      quizzesDone,
      quizzesTotal,
      percent: parts ? Math.min(100, Math.round(((itemsDone + quizzesDone) / parts) * 100)) : 0,
      completed: Boolean(c && !c.revoked),
    },
    course: { slug: enrollment.slug, title: enrollment.title, titleBn: enrollment.title_bn },
    batch: enrollment.batch,
    regNo: enrollment.registration_id ? regNo(enrollment.registration_id) : null,
    status: enrollment.status,
    approvedAt: enrollment.approved_at,
    modules,
    marks: {
      dailyScore,
      dailyMax,
      dailyOutOf: LMS_RULES.marks.dailyQuizzes,
      dailyScaled: dailyMax ? Math.round((dailyScore / dailyMax) * LMS_RULES.marks.dailyQuizzes * 10) / 10 : 0,
      finalScore,
      finalMax,
      finalOutOf: LMS_RULES.marks.finalExam,
      finalScaled:
        finalScore === null || !finalMax ? null : Math.round((finalScore / finalMax) * LMS_RULES.marks.finalExam * 10) / 10,
    },
    certificate: c && !c.revoked ? { certificateNo: c.certificate_no } : null,
  };
}

// ---------- routes ----------

export function registerLmsRoutes(app, { pool, requireStaff }) {
  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 60, // a whole lab shares one IP; per-account lockout does the real work
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'অনেকবার চেষ্টা করা হয়েছে। ১৫ মিনিট পর আবার চেষ্টা করুন।' },
  });
  const studentLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 1500,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'অনেক বেশি অনুরোধ। একটু পর আবার চেষ্টা করুন।' },
  });
  const staffLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 400,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    message: { error: 'Too many requests. Please try again later.' },
  });

  const wrap = (fn) => async (req, res) => {
    try {
      await fn(req, res);
    } catch (error) {
      if (error instanceof HttpError || error instanceof CertificateError) {
        return res.status(error.status).json({ error: error.message });
      }
      console.error(`LMS ${req.method} ${req.path} failed:`, error);
      res.status(500).json({ error: 'সার্ভারে সমস্যা হয়েছে। আবার চেষ্টা করুন।' });
    }
  };

  // State-changing student requests must carry this header. Cross-site pages cannot add
  // it without a CORS preflight (which this API refuses), so it blocks CSRF on top of SameSite.
  const requireLmsHeader = (req, res, next) => {
    if (req.method !== 'GET' && req.get('x-lms') !== '1') return res.status(403).json({ error: 'Forbidden' });
    next();
  };

  const requireStudent = async (req, res, next) => {
    try {
      const token = readCookie(req, COOKIE);
      if (!token || token.length > 100) return res.status(401).json({ error: 'লগইন করুন।' });
      const tokenHash = sha256(token);
      const { rows } = await pool.query(
        `SELECT st.id, st.name, st.phone, st.email, st.photo_file, st.created_at FROM lms_sessions s JOIN lms_students st ON st.id = s.student_id
          WHERE s.token_hash = $1 AND s.expires_at > NOW()`,
        [tokenHash]
      );
      if (!rows[0]) return res.status(401).json({ error: 'সেশন শেষ হয়েছে। আবার লগইন করুন।' });
      req.student = rows[0];
      req.sessionHash = tokenHash;
      pool
        .query(`UPDATE lms_sessions SET last_seen_at = NOW() WHERE token_hash = $1 AND last_seen_at < NOW() - INTERVAL '5 minutes'`, [tokenHash])
        .catch(() => {});
      next();
    } catch (error) {
      console.error('LMS session check failed:', error);
      res.status(500).json({ error: 'সার্ভারে সমস্যা হয়েছে। আবার চেষ্টা করুন।' });
    }
  };

  async function loadEnrollment(studentId, enrollmentId) {
    const { rows } = await pool.query(
      `SELECT e.*, c.slug, c.title, c.title_bn FROM lms_enrollments e JOIN lms_courses c ON c.id = e.course_id
        WHERE e.id = $1 AND e.student_id = $2 AND c.status <> 'draft'`,
      [enrollmentId, studentId]
    );
    const e = rows[0];
    if (!e) throw new HttpError(404, 'কোর্সটি পাওয়া যায়নি।');
    if (e.status === 'suspended') throw new HttpError(403, 'আপনার এই কোর্সের অ্যাক্সেস বন্ধ আছে। সেন্টারে যোগাযোগ করুন।');
    if (e.status === 'withdrawn') throw new HttpError(403, 'আপনি এই কোর্স থেকে প্রত্যাহার হয়েছেন। সেন্টারে যোগাযোগ করুন।');
    return e;
  }

  async function loadAttemptForStudent(studentId, attemptId) {
    const { rows } = await pool.query(
      `SELECT a.*, e.batch, e.status FROM lms_attempts a JOIN lms_enrollments e ON e.id = a.enrollment_id
        WHERE a.id = $1 AND e.student_id = $2`,
      [attemptId, studentId]
    );
    if (!rows[0]) throw new HttpError(404, 'পরীক্ষাটি পাওয়া যায়নি।');
    if (rows[0].status === 'withdrawn') throw new HttpError(403, 'আপনি এই কোর্স থেকে প্রত্যাহার হয়েছেন। সেন্টারে যোগাযোগ করুন।');
    return rows[0];
  }

  const scheduleFor = async (batch, moduleId) =>
    (await pool.query('SELECT * FROM lms_schedule WHERE batch = $1 AND module_id = $2', [batch, moduleId])).rows[0];

  /** Save answers ({ questionId: shownOptionIndex | null }) onto an open attempt. */
  async function saveAnswers(attempt, rawAnswers, tabSwitches) {
    const answers = { ...attempt.answers };
    if (rawAnswers && typeof rawAnswers === 'object') {
      const items = new Map(attempt.items.map((it) => [String(it.q), it]));
      for (const [key, value] of Object.entries(rawAnswers)) {
        const it = items.get(key);
        if (!it) continue;
        if (value === null) delete answers[it.q];
        else if (Number.isInteger(value) && value >= 0 && value < it.order.length) answers[it.q] = it.order[value];
      }
    }
    const switches = Number.isInteger(tabSwitches) && tabSwitches >= 0 ? Math.min(tabSwitches, 10000) : 0;
    const { rows } = await pool.query(
      `UPDATE lms_attempts SET answers = $2, tab_switches = GREATEST(tab_switches, $3)
        WHERE id = $1 AND submitted_at IS NULL RETURNING *`,
      [attempt.id, JSON.stringify(answers), switches]
    );
    return rows[0];
  }

  const withinTime = (attempt) => Date.now() <= new Date(attempt.deadline_at).getTime() + LMS_RULES.graceSeconds * 1000;

  // ---------- student: auth ----------

  app.post('/api/lms/login', loginLimiter, requireLmsHeader, wrap(async (req, res) => {
    // Log in with the mobile number or the email address, plus the PIN
    const id = String(req.body?.login ?? req.body?.phone ?? '').trim();
    const email = id.includes('@') ? cleanEmail(id) : null;
    const phone = email ? null : normalizePhone(id.replace(/[০-৯]/g, (d) => String('০১২৩৪৫৬৭৮৯'.indexOf(d))));
    const pin = typeof req.body?.pin === 'string' ? req.body.pin.replace(/[০-৯]/g, (d) => String('০১২৩৪৫৬৭৮৯'.indexOf(d))).trim() : '';
    const invalid = new HttpError(401, 'মোবাইল নম্বর/ইমেইল বা PIN সঠিক নয়।');
    if ((!phone && !email) || !/^\d{4,8}$/.test(pin)) throw invalid;

    const { rows } = email
      ? await pool.query('SELECT * FROM lms_students WHERE lower(email) = $1', [email])
      : await pool.query('SELECT * FROM lms_students WHERE phone = $1', [phone]);
    const student = rows[0];
    if (student?.locked_until && new Date(student.locked_until) > new Date()) {
      throw new HttpError(429, `অনেকবার ভুল PIN দেওয়া হয়েছে। ${toBn(LMS_RULES.lockMinutes)} মিনিট পর আবার চেষ্টা করুন অথবা সেন্টারে যোগাযোগ করুন।`);
    }
    // Always run the hash so a wrong phone and a wrong PIN take the same time
    let ok = await checkPin(pin, student?.pin_hash);
    // A PIN sent by "Forgot PIN" works until it expires; using it makes it the PIN
    const pendingOk = !ok && student?.pending_pin_hash && new Date(student.pending_pin_expires) > new Date() && (await checkPin(pin, student.pending_pin_hash));
    if (pendingOk) {
      await pool.query('UPDATE lms_students SET pin_hash = pending_pin_hash, pending_pin_hash = NULL, pending_pin_expires = NULL, updated_at = NOW() WHERE id = $1', [student.id]);
      ok = true;
    }
    if (!student || !ok) {
      if (student) {
        await pool.query(
          `UPDATE lms_students
              SET failed_logins = CASE WHEN failed_logins + 1 >= $2 THEN 0 ELSE failed_logins + 1 END,
                  locked_until = CASE WHEN failed_logins + 1 >= $2 THEN NOW() + make_interval(mins => $3) ELSE locked_until END
            WHERE id = $1`,
          [student.id, LMS_RULES.maxFailedLogins, LMS_RULES.lockMinutes]
        );
      }
      throw invalid;
    }
    // Students without a running course can still log in: to buy one, or to see past certificates

    const token = crypto.randomBytes(32).toString('base64url');
    const maxAge = LMS_RULES.sessionDays * 24 * 3600;
    await pool.query('UPDATE lms_students SET failed_logins = 0, locked_until = NULL WHERE id = $1', [student.id]);
    await pool.query(
      `INSERT INTO lms_sessions (token_hash, student_id, expires_at) VALUES ($1, $2, NOW() + make_interval(secs => $3))`,
      [sha256(token), student.id, maxAge]
    );
    await pool.query('DELETE FROM lms_sessions WHERE student_id = $1 AND expires_at < NOW()', [student.id]);
    res.setHeader('Set-Cookie', sessionCookie(req, token, maxAge));
    res.json({ success: true, name: student.name });
  }));

  app.use('/api/lms', (req, res, next) => (req.path.startsWith('/admin') ? next() : studentLimiter(req, res, next)));

  app.post('/api/lms/logout', requireLmsHeader, (req, res) => {
    const token = readCookie(req, COOKIE);
    if (token) pool.query('DELETE FROM lms_sessions WHERE token_hash = $1', [sha256(token)]).catch(() => {});
    res.setHeader('Set-Cookie', sessionCookie(req, '', 0));
    res.json({ success: true });
  });

  // ---------- student: profile & course ----------

  app.get('/api/lms/me', requireStudent, wrap(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT e.*, c.slug, c.title, c.title_bn FROM lms_enrollments e JOIN lms_courses c ON c.id = e.course_id
        WHERE e.student_id = $1 AND e.status NOT IN ('suspended', 'withdrawn') AND c.status <> 'draft' ORDER BY e.created_at DESC`,
      [req.student.id]
    );
    const enrollments = [];
    for (const e of rows) enrollments.push(await enrollmentOverview(pool, e));
    // Every certificate earned, including courses that are no longer running
    const certs = await pool.query(
      `SELECT fc.certificate_no, fc.issued_at, c.title, c.title_bn
         FROM fc_certificates fc
         JOIN lms_enrollments e ON e.id = fc.enrollment_id OR (fc.registration_id IS NOT NULL AND e.registration_id = fc.registration_id)
         JOIN lms_courses c ON c.id = e.course_id
        WHERE e.student_id = $1 AND NOT fc.revoked
        ORDER BY fc.issued_at DESC`,
      [req.student.id]
    ).catch(() => ({ rows: [] }));
    // Courses asked for with "pay cash at the centre", not yet confirmed by staff
    const cash = await pool.query(
      `SELECT o.order_id, o.amount, o.batch, o.created_at, c.title, c.title_bn FROM lms_orders o JOIN lms_courses c ON c.id = o.course_id
        WHERE o.phone = $1 AND o.status = 'cash_due' ORDER BY o.created_at DESC`,
      [req.student.phone]
    );
    const seen = new Set();
    const upcoming = await upcomingClasses(pool, req.student.id).catch(() => []);
    const [attendanceList, notices] = await Promise.all([
      studentAttendance(pool, req.student.id).catch(() => []),
      studentNoticeSummary(pool, req.student.id).catch(() => ({ unread: 0, latest: [] })),
    ]);
    const assignments = await studentAssignmentSummary(pool, req.student.id).catch(() => ({ todo: 0, graded: 0, next: [] }));
    res.json({
      attendance: attendanceList.map((a) => ({ enrollmentId: a.enrollmentId, summary: a.summary })),
      notices,
      assignments,
      upcomingClasses: upcoming,
      cashRequests: cash.rows.map((r) => ({ orderId: r.order_id, amount: Number(r.amount), batch: r.batch, createdAt: r.created_at, course: { title: r.title, titleBn: r.title_bn } })),
      student: {
        name: req.student.name,
        phone: maskPhone(req.student.phone),
        email: req.student.email ?? null,
        photoUrl: req.student.photo_file ? `/api/lms/me/photo?v=${req.student.photo_file.slice(0, 8)}` : null,
        memberSince: req.student.created_at,
      },
      enrollments,
      certificates: certs.rows
        .filter((r) => !seen.has(r.certificate_no) && seen.add(r.certificate_no))
        .map((r) => ({ certificateNo: r.certificate_no, issuedAt: r.issued_at, course: { title: r.title, titleBn: r.title_bn } })),
    });
  }));

  app.post('/api/lms/me/pin', requireStudent, requireLmsHeader, wrap(async (req, res) => {
    const current = String(req.body?.currentPin ?? '');
    const next = String(req.body?.newPin ?? '');
    if (!/^\d{6}$/.test(next)) throw new HttpError(400, 'নতুন PIN ৬ সংখ্যার হতে হবে।');
    if (/^(\d)\1{5}$/.test(next) || next === '123456' || next === '654321') {
      throw new HttpError(400, 'সহজে অনুমান করা যায় এমন PIN দেবেন না।');
    }
    const { rows } = await pool.query('SELECT pin_hash FROM lms_students WHERE id = $1', [req.student.id]);
    if (!(await checkPin(current, rows[0]?.pin_hash))) throw new HttpError(400, 'বর্তমান PIN সঠিক নয়।');
    await pool.query('UPDATE lms_students SET pin_hash = $2, updated_at = NOW() WHERE id = $1', [req.student.id, await hashPin(next)]);
    // Sign out every other device
    await pool.query('DELETE FROM lms_sessions WHERE student_id = $1 AND token_hash <> $2', [req.student.id, req.sessionHash]);
    res.json({ success: true });
  }));

  app.get('/api/lms/enrollments/:id', requireStudent, wrap(async (req, res) => {
    const e = await loadEnrollment(req.student.id, Number(req.params.id));
    res.json(await enrollmentOverview(pool, e));
  }));

  function sendResource(res, r) {
    res.setHeader('Content-Type', r.mime);
    res.setHeader('Content-Disposition', attachmentHeader(r.file_name));
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.sendFile(path.join(UPLOAD_ROOT, 'resources', r.stored_name), { cacheControl: false, headers: { 'Content-Type': r.mime } }, (err) => {
      if (err && !res.headersSent) res.status(404).json({ error: 'File not found' });
    });
  }

  // ---------- student: class materials ----------

  /** The day, if this student may see it (day opened for their batch). */
  async function loadOpenModule(enrollment, moduleId) {
    const { rows } = await pool.query(
      `SELECT m.*, COALESCE(s.unlocked, FALSE) AS unlocked FROM lms_modules m
         LEFT JOIN lms_schedule s ON s.module_id = m.id AND s.batch = $3
        WHERE m.id = $1 AND m.course_id = $2`,
      [moduleId, enrollment.course_id, enrollment.batch]
    );
    const m = rows[0];
    if (!m) throw new HttpError(404, 'দিনটি পাওয়া যায়নি।');
    if (!m.unlocked) throw new HttpError(403, 'এই দিনটি এখনো খোলা হয়নি।');
    return m;
  }

  // Everything for one day: slides count, guided lab, practice tasks, the student's ticks and quiz state
  app.get('/api/lms/enrollments/:id/modules/:moduleId', requireStudent, wrap(async (req, res) => {
    const e = await loadEnrollment(req.student.id, Number(req.params.id));
    const m = await loadOpenModule(e, Number(req.params.moduleId));
    const [overview, progress, files, videos] = await Promise.all([
      enrollmentOverview(pool, e),
      pool.query('SELECT item_key, value FROM lms_progress WHERE enrollment_id = $1 AND module_id = $2', [e.id, m.id]),
      pool.query(`SELECT * FROM lms_resources WHERE module_id = $1 AND audience = 'students' ORDER BY created_at`, [m.id]),
      pool.query(`SELECT * FROM lms_videos WHERE module_id = $1 AND audience = 'students' AND NOT hidden ORDER BY position, id`, [m.id]),
    ]);
    const summary = overview.modules.find((x) => x.id === m.id);
    res.json({
      enrollmentId: e.id,
      ...summary,
      guide: m.content?.guide ? { ...m.content.guide, trainer: undefined } : null,
      practice: m.content?.practice ?? null,
      ticks: Object.fromEntries(progress.rows.map((r) => [r.item_key, r.value])),
      slidesVersion: m.slides_dir ? m.slides_dir.split('-').pop() : 'original',
      videoList: videos.rows.map((v) => publicVideo(v)),
      resources: files.rows.map(({ uploaded_by, ...r }) => publicResource(r)), // eslint-disable-line no-unused-vars
    });
  }));

  app.get('/api/lms/enrollments/:id/modules/:moduleId/resources/:rid', requireStudent, wrap(async (req, res) => {
    const e = await loadEnrollment(req.student.id, Number(req.params.id));
    const m = await loadOpenModule(e, Number(req.params.moduleId));
    const { rows } = await pool.query(
      `SELECT * FROM lms_resources WHERE id = $1 AND module_id = $2 AND audience = 'students'`,
      [Number(req.params.rid), m.id]
    );
    if (!rows[0]) throw new HttpError(404, 'ফাইলটি পাওয়া যায়নি।');
    sendResource(res, rows[0]);
  }));

  // Slide image. Served through the API so only enrolled students of an opened day can see it.
  app.get('/api/lms/enrollments/:id/modules/:moduleId/slides/:n', requireStudent, wrap(async (req, res) => {
    const e = await loadEnrollment(req.student.id, Number(req.params.id));
    const m = await loadOpenModule(e, Number(req.params.moduleId));
    const n = Number(req.params.n);
    if (!Number.isInteger(n) || n < 1 || n > m.slide_count) throw new HttpError(404, 'স্লাইড পাওয়া যায়নি।');
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.sendFile(moduleSlideFile(e.slug, m, n), { cacheControl: false }, (err) => {
      if (err && !res.headersSent) res.status(404).json({ error: 'স্লাইড পাওয়া যায়নি।' });
    });
  }));

  // Tick / untick an item: { key: 'lab1.3' | 'task2' | 'slides' | 'self4', value: 'done' | 'yes' | 'more' | null }
  app.put('/api/lms/enrollments/:id/modules/:moduleId/progress', requireStudent, requireLmsHeader, wrap(async (req, res) => {
    const e = await loadEnrollment(req.student.id, Number(req.params.id));
    const m = await loadOpenModule(e, Number(req.params.moduleId));
    const key = String(req.body?.key ?? '');
    const value = req.body?.value ?? null;
    const vids = (await studentVideoIds(pool, [m.id])).get(m.id);
    const items = progressItems(m.content, m.slide_count, vids);
    const allowed = items.get(key);
    if (!allowed) throw new HttpError(400, 'Unknown item');
    if (value === null) {
      await pool.query('DELETE FROM lms_progress WHERE enrollment_id = $1 AND module_id = $2 AND item_key = $3', [e.id, m.id, key]);
    } else {
      if (!allowed.includes(value)) throw new HttpError(400, 'Invalid value');
      await pool.query(
        `INSERT INTO lms_progress (enrollment_id, module_id, item_key, value) VALUES ($1, $2, $3, $4)
         ON CONFLICT (enrollment_id, module_id, item_key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
        [e.id, m.id, key, value]
      );
    }
    const { rows } = await pool.query('SELECT item_key FROM lms_progress WHERE enrollment_id = $1 AND module_id = $2', [e.id, m.id]);
    res.json({ done: countDone(rows.map((r) => r.item_key), items), total: progressTotal(m.content, m.slide_count, vids) });
  }));

  // ---------- student: quizzes ----------

  // Start (or resume) the quiz of a day
  app.post('/api/lms/enrollments/:id/modules/:moduleId/quiz', requireStudent, requireLmsHeader, wrap(async (req, res) => {
    const e = await loadEnrollment(req.student.id, Number(req.params.id));
    const moduleId = Number(req.params.moduleId);
    const { rows: mods } = await pool.query('SELECT * FROM lms_modules WHERE id = $1 AND course_id = $2', [moduleId, e.course_id]);
    const module = mods[0];
    if (!module) throw new HttpError(404, 'দিনটি পাওয়া যায়নি।');

    await finalizeExpired(pool, [e.id]);
    const existing = (await pool.query('SELECT * FROM lms_attempts WHERE enrollment_id = $1 AND module_id = $2', [e.id, moduleId])).rows[0];
    if (existing?.submitted_at) return res.status(409).json({ error: 'এই পরীক্ষা আগেই জমা দেওয়া হয়েছে।', attemptId: existing.id });
    if (existing) return res.json(await attemptPayload(pool, existing));

    const schedule = await scheduleFor(e.batch, moduleId);
    const state = quizState(module, schedule, null);
    if (state === 'locked') throw new HttpError(403, 'এই দিনটি এখনো খোলা হয়নি।');
    if (state === 'none') throw new HttpError(404, 'এই দিনে কোনো কুইজ নেই।');
    if (state === 'not_open') throw new HttpError(403, 'পরীক্ষা এখনো শুরু হয়নি।');
    if (state === 'missed') throw new HttpError(403, 'পরীক্ষার সময় শেষ হয়ে গেছে।');

    const { rows: bank } = await pool.query(
      `SELECT id, day_no, difficulty, options FROM lms_questions
        WHERE course_id = $1 AND qtype = 'mcq' AND active
          AND ($2::text = 'final' OR day_no = $3)`,
      [e.course_id, module.quiz_kind, module.day_no]
    );
    let chosen;
    if (module.quiz_kind === 'final') {
      const byDay = {};
      for (const q of bank) (byDay[q.day_no] ||= []).push(q);
      chosen = spreadOverDays(byDay, module.quiz_questions);
    } else {
      chosen = pickQuestions(bank, module.quiz_questions);
    }
    if (!chosen.length) throw new HttpError(503, 'প্রশ্ন পাওয়া যায়নি। ট্রেইনারকে জানান।');
    const items = chosen.map((q) => ({ q: q.id, order: shuffle(q.options.map((_, i) => i)) }));

    const inserted = await pool.query(
      `INSERT INTO lms_attempts (enrollment_id, module_id, kind, items, deadline_at, max_score)
            VALUES ($1, $2, $3, $4, NOW() + make_interval(mins => $5), $6)
       ON CONFLICT (enrollment_id, module_id) DO NOTHING RETURNING *`,
      [e.id, moduleId, module.quiz_kind, JSON.stringify(items), module.quiz_minutes, items.length]
    );
    // A double click can race: use whichever attempt won
    const attempt =
      inserted.rows[0] ||
      (await pool.query('SELECT * FROM lms_attempts WHERE enrollment_id = $1 AND module_id = $2', [e.id, moduleId])).rows[0];
    res.status(inserted.rows[0] ? 201 : 200).json(await attemptPayload(pool, attempt));
  }));

  // Resume an attempt (e.g. after a page reload) or read its result once submitted
  app.get('/api/lms/attempts/:id', requireStudent, wrap(async (req, res) => {
    let attempt = await loadAttemptForStudent(req.student.id, Number(req.params.id));
    if (!attempt.submitted_at && !withinTime(attempt)) attempt = await gradeAttempt(pool, attempt.id, { auto: true });
    if (!attempt.submitted_at) return res.json({ state: 'in_progress', attempt: await attemptPayload(pool, attempt) });
    res.json({ state: 'submitted', result: await resultPayload(pool, attempt, await scheduleFor(attempt.batch, attempt.module_id)) });
  }));

  // Autosave
  app.put('/api/lms/attempts/:id/answers', requireStudent, requireLmsHeader, wrap(async (req, res) => {
    const attempt = await loadAttemptForStudent(req.student.id, Number(req.params.id));
    if (attempt.submitted_at) throw new HttpError(409, 'পরীক্ষা জমা হয়ে গেছে।');
    if (!withinTime(attempt)) {
      await gradeAttempt(pool, attempt.id, { auto: true });
      throw new HttpError(409, 'সময় শেষ। আপনার উত্তর জমা হয়ে গেছে।');
    }
    const saved = await saveAnswers(attempt, req.body?.answers, req.body?.tabSwitches);
    res.json({ success: true, saved: saved ? Object.keys(saved.answers).length : 0 });
  }));

  app.post('/api/lms/attempts/:id/submit', requireStudent, requireLmsHeader, wrap(async (req, res) => {
    const attempt = await loadAttemptForStudent(req.student.id, Number(req.params.id));
    if (!attempt.submitted_at) {
      // Late answers are ignored; what was autosaved in time still counts
      const onTime = withinTime(attempt);
      if (onTime) await saveAnswers(attempt, req.body?.answers, req.body?.tabSwitches);
      await gradeAttempt(pool, attempt.id, { auto: !onTime });
    }
    const graded = await loadAttemptForStudent(req.student.id, attempt.id);
    res.json(await resultPayload(pool, graded, await scheduleFor(graded.batch, graded.module_id)));
  }));

  // ---------- staff (admin key) ----------

  const admin = '/api/lms/admin';
  // Trainers limited to their assigned courses/batches (see access.js); admins and unassigned trainers see all
  const staff = [staffLimiter, requireStaff, makeScopeGuard(pool)];

  async function courseBySlug(slug) {
    const { rows } = await pool.query('SELECT * FROM lms_courses WHERE slug = $1', [slug || 'basic-computer-7d']);
    if (!rows[0]) throw new HttpError(404, 'Course not found');
    return rows[0];
  }

  const isBatch = (b) => typeof b === 'string' && /^[\w-]{1,20}$/.test(b);

  /** Batch to show when none is picked: the course's current batch, else its newest one. */
  async function defaultBatch(course) {
    const cur = await courseCurrentBatch(pool, course.id);
    if (cur) return cur.code;
    const { rows } = await pool.query('SELECT code FROM fc_batches WHERE course_id = $1 ORDER BY start_date DESC NULLS LAST, id DESC LIMIT 1', [course.id]);
    return rows[0]?.code ?? '';
  }

  app.get(`${admin}/overview`, ...staff, wrap(async (req, res) => {
    const course = await courseBySlug(req.query.course);
    const builtin = course.source === 'builtin';
    const batch = isBatch(req.query.batch) ? req.query.batch : await defaultBatch(course);
    const enrolled = await pool.query('SELECT id FROM lms_enrollments WHERE course_id = $1 AND batch = $2', [course.id, batch]);
    await finalizeExpired(pool, enrolled.rows.map((r) => r.id));

    const [modules, students, attempts, batches] = await Promise.all([
      pool.query(
        `SELECT m.id, m.day_no, m.title_bn, m.title_en, m.quiz_kind, m.quiz_questions, m.quiz_minutes, m.content, m.slide_count,
                COALESCE(s.unlocked, FALSE) AS unlocked, s.quiz_opens_at, s.quiz_closes_at
           FROM lms_modules m LEFT JOIN lms_schedule s ON s.module_id = m.id AND s.batch = $2
          WHERE m.course_id = $1 ORDER BY m.day_no`,
        [course.id, batch]
      ),
      builtin ? pool.query(
        `SELECT r.id AS registration_id, r.name, r.phone, r.admission_paid, r.certificate_paid, r.wants_certificate,
                e.id AS enrollment_id, e.status, e.approved_at, e.approved_by, e.withdrawn_at, e.withdrawn_by, e.withdraw_reason,
                st.id AS student_id, (st.pin_hash IS NOT NULL) AS has_pin, st.locked_until,
                (SELECT MAX(last_seen_at) FROM lms_sessions ss WHERE ss.student_id = st.id) AS last_seen_at,
                c.certificate_no, c.revoked AS certificate_revoked
           FROM fc_registrations r
           LEFT JOIN lms_enrollments e ON e.registration_id = r.id AND e.course_id = $2
           LEFT JOIN lms_students st ON st.id = e.student_id
           LEFT JOIN fc_certificates c ON c.registration_id = r.id
          WHERE r.batch = $1 AND (r.admission_paid OR e.id IS NOT NULL)
          ORDER BY r.id`,
        [batch, course.id]
      ) : pool.query(
        // Staff-made courses: students are added straight to the course (no website registration)
        `SELECT e.registration_id, st.name, st.phone, TRUE AS admission_paid, TRUE AS certificate_paid, TRUE AS wants_certificate,
                e.id AS enrollment_id, e.status, e.approved_at, e.approved_by, e.withdrawn_at, e.withdrawn_by, e.withdraw_reason,
                st.id AS student_id, (st.pin_hash IS NOT NULL) AS has_pin, st.locked_until,
                (SELECT MAX(last_seen_at) FROM lms_sessions ss WHERE ss.student_id = st.id) AS last_seen_at,
                fc.certificate_no, fc.revoked AS certificate_revoked
           FROM lms_enrollments e JOIN lms_students st ON st.id = e.student_id
           LEFT JOIN fc_certificates fc ON fc.enrollment_id = e.id
          WHERE e.course_id = $1 AND e.batch = $2
          ORDER BY st.name`,
        [course.id, batch]
      ),
      pool.query(
        `SELECT a.id, a.enrollment_id, a.module_id, a.score, a.max_score, a.submitted_at, a.deadline_at,
                a.auto_submitted, a.tab_switches
           FROM lms_attempts a JOIN lms_enrollments e ON e.id = a.enrollment_id
          WHERE e.course_id = $1 AND e.batch = $2`,
        [course.id, batch]
      ),
      // Only this course's batches (a batch belongs to one course)
      pool.query('SELECT code AS batch FROM fc_batches WHERE course_id = $1 ORDER BY start_date DESC NULLS LAST, id DESC', [course.id]),
    ]);
    const [prog, overviewVideos] = await Promise.all([
      pool.query(
        `SELECT p.enrollment_id, p.module_id, p.item_key FROM lms_progress p
           JOIN lms_enrollments e ON e.id = p.enrollment_id
          WHERE e.course_id = $1 AND e.batch = $2`,
        [course.id, batch]
      ),
      studentVideoIds(pool, modules.rows.map((m) => m.id)),
    ]);
    const itemsByModule = new Map(modules.rows.map((m) => [m.id, progressItems(m.content, m.slide_count, overviewVideos.get(m.id))]));
    const progressByEnrollment = {};
    for (const r of prog.rows) {
      const items = itemsByModule.get(r.module_id);
      if (!items || r.item_key.startsWith('self') || !items.has(r.item_key)) continue;
      const row = (progressByEnrollment[r.enrollment_id] ||= {});
      row[r.module_id] = (row[r.module_id] || 0) + 1;
    }

    const byEnrollment = {};
    for (const a of attempts.rows) (byEnrollment[a.enrollment_id] ||= {})[a.module_id] = a;
    const attendance = await attendanceByEnrollment(pool, students.rows.map((s) => s.enrollment_id).filter(Boolean)).catch(() => new Map());
    const dailyMax = modules.rows.filter((m) => m.quiz_kind === 'daily').reduce((s, m) => s + m.quiz_questions, 0);
    const finalModule = modules.rows.find((m) => m.quiz_kind === 'final');

    res.json({
      course: { id: course.id, slug: course.slug, title: course.title, titleBn: course.title_bn, builtin, status: course.status },
      batch,
      batches: filterBatches(await staffScope(pool, req), course.id, [...new Set([...(batch ? [batch] : []), ...batches.rows.map((r) => r.batch)])]),
      rules: LMS_RULES.marks,
      modules: modules.rows.map(({ content, ...m }) => ({ ...m, progress_total: progressTotal(content, m.slide_count, overviewVideos.get(m.id)) })),
      students: students.rows.map((s) => {
        const att = byEnrollment[s.enrollment_id] || {};
        let dailyScore = 0;
        for (const m of modules.rows) if (m.quiz_kind === 'daily' && att[m.id]?.submitted_at) dailyScore += att[m.id].score;
        const fin = finalModule && att[finalModule.id];
        return {
          ...s,
          reg_no: s.registration_id ? regNo(s.registration_id) : null,
          attendance: s.enrollment_id ? attendance.get(s.enrollment_id) ?? null : null,
          attempts: att,
          progress: progressByEnrollment[s.enrollment_id] || {},
          marks: {
            dailyScore,
            dailyMax,
            dailyScaled: dailyMax ? Math.round((dailyScore / dailyMax) * LMS_RULES.marks.dailyQuizzes * 10) / 10 : 0,
            finalScore: fin?.submitted_at ? fin.score : null,
            finalScaled:
              fin?.submitted_at && fin.max_score
                ? Math.round((fin.score / fin.max_score) * LMS_RULES.marks.finalExam * 10) / 10
                : null,
          },
        };
      }),
    });
  }));

  // ----- class materials for staff (admin + trainer): slides, full guide incl. trainer notes, practice, class progress -----

  async function staffModule(moduleId) {
    const { rows } = await pool.query(
      `SELECT m.*, c.slug, c.source FROM lms_modules m JOIN lms_courses c ON c.id = m.course_id WHERE m.id = $1`,
      [moduleId]
    );
    if (!rows[0]) throw new HttpError(404, 'Day not found');
    return rows[0];
  }

  app.get(`${admin}/materials`, ...staff, wrap(async (req, res) => {
    const course = await courseBySlug(req.query.course);
    const { rows } = await pool.query(
      `SELECT id, day_no, title_bn, title_en, quiz_kind, quiz_questions, quiz_minutes, slide_count, content,
              (SELECT COUNT(*)::int FROM lms_questions q WHERE q.course_id = m.course_id AND q.day_no = m.day_no AND q.active AND q.qtype = 'mcq') AS question_count
         FROM lms_modules m WHERE course_id = $1 ORDER BY day_no`,
      [course.id]
    );
    const vids = await studentVideoIds(pool, rows.map((m) => m.id));
    res.json({
      course: { id: course.id, slug: course.slug, title: course.title, titleBn: course.title_bn, builtin: course.source === 'builtin', status: course.status },
      modules: rows.map(({ content, ...m }) => ({
        ...m,
        labs: content?.guide?.labs?.length ?? 0,
        tasks: content?.practice?.tasks?.length ?? 0,
        videos: vids.get(m.id)?.length || 0,
        progress_total: progressTotal(content, m.slide_count, vids.get(m.id)),
      })),
    });
  }));

  app.get(`${admin}/materials/:moduleId`, ...staff, wrap(async (req, res) => {
    const m = await staffModule(Number(req.params.moduleId));
    const [files, videos, questions] = await Promise.all([
      pool.query('SELECT * FROM lms_resources WHERE module_id = $1 ORDER BY created_at', [m.id]),
      pool.query('SELECT * FROM lms_videos WHERE module_id = $1 ORDER BY position, id', [m.id]),
      pool.query(`SELECT COUNT(*)::int AS n FROM lms_questions WHERE course_id = $1 AND day_no = $2 AND active AND qtype = 'mcq'`, [m.course_id, m.day_no]),
    ]);
    res.json({
      builtin: m.source === 'builtin',
      questionCount: questions.rows[0].n,
      contentUpdated: m.content_updated_at ? { by: m.content_updated_by, at: m.content_updated_at } : null,
      resources: files.rows.map(publicResource),
      videos: videos.rows.map((v) => publicVideo(v, true)),
      slidesSource: m.slides_dir ? { type: 'uploaded', by: m.slides_uploaded_by, at: m.slides_uploaded_at } : { type: 'original' },
      slidesVersion: m.slides_dir ? m.slides_dir.split('-').pop() : 'original',
      id: m.id,
      day: m.day_no,
      titleBn: m.title_bn,
      titleEn: m.title_en,
      quizKind: m.quiz_kind,
      quizQuestions: m.quiz_questions,
      quizMinutes: m.quiz_minutes,
      slides: m.slide_count,
      guide: m.content?.guide ?? null,
      practice: m.content?.practice ?? null,
    });
  }));

  app.get(`${admin}/materials/:moduleId/slides/:n`, ...staff, wrap(async (req, res) => {
    const m = await staffModule(Number(req.params.moduleId));
    const n = Number(req.params.n);
    if (!Number.isInteger(n) || n < 1 || n > m.slide_count) throw new HttpError(404, 'Slide not found');
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.sendFile(moduleSlideFile(m.slug, m, n), { cacheControl: false }, (err) => {
      if (err && !res.headersSent) res.status(404).json({ error: 'Slide not found' });
    });
  }));

  // ----- uploads (admin + trainer) -----

  const rawBody = (limit) => express.raw({ type: () => true, limit });

  // Replace a day's slides with a PDF (PowerPoint: File → Save As → PDF). Each page becomes a slide image.
  app.post(`${admin}/materials/:moduleId/slides`, ...staff, rawBody(MAX_SLIDES_PDF), wrap(async (req, res) => {
    const m = await staffModule(Number(req.params.moduleId));
    const body = req.body;
    if (!Buffer.isBuffer(body) || body.length < 100 || body.subarray(0, 5).toString('latin1') !== '%PDF-') {
      throw new HttpError(400, 'Please upload a PDF file. In PowerPoint use File → Save As → PDF.');
    }
    const dirName = `slides/m${m.id}-${Date.now().toString(36)}`;
    const dir = path.join(UPLOAD_ROOT, dirName);
    await mkdir(dir, { recursive: true });
    const pdf = path.join(dir, 'source.pdf');
    try {
      await writeFile(pdf, body);
      await run('pdftoppm', ['-jpeg', '-jpegopt', 'quality=85', '-scale-to-x', '1600', '-scale-to-y', '-1', '-l', String(MAX_PDF_PAGES), pdf, path.join(dir, 'p')], { timeout: 180000 });
      // pdftoppm names pages p-1.jpg or p-01.jpg (padding depends on the page count): renumber as 01.jpg, 02.jpg, …
      const pages = (await readdir(dir))
        .filter((f) => /^p-\d+\.jpg$/.test(f))
        .sort((a, b) => Number(a.match(/\d+/)[0]) - Number(b.match(/\d+/)[0]));
      if (!pages.length) throw new HttpError(400, 'No pages could be read from this PDF.');
      for (let i = 0; i < pages.length; i += 1) {
        await rename(path.join(dir, pages[i]), path.join(dir, `${String(i + 1).padStart(2, '0')}.jpg`));
      }
      await rm(pdf, { force: true });
      const old = m.slides_dir;
      await pool.query(
        `UPDATE lms_modules SET slides_dir = $2, slide_count = $3, slides_uploaded_by = $4, slides_uploaded_at = NOW() WHERE id = $1`,
        [m.id, dirName, pages.length, req.staff?.name ?? null]
      );
      if (old) await rm(path.join(UPLOAD_ROOT, old), { recursive: true, force: true });
      res.status(201).json({ slides: pages.length });
    } catch (error) {
      await rm(dir, { recursive: true, force: true });
      if (error instanceof HttpError) throw error;
      if (error.code === 'ENOENT') throw new HttpError(500, 'The PDF converter (pdftoppm) is not installed on the server.');
      console.error('Slides PDF conversion failed:', error.message);
      throw new HttpError(400, 'This PDF could not be converted. Try saving it again as PDF and upload once more.');
    }
  }));

  // Go back to the slides that came with the course
  app.delete(`${admin}/materials/:moduleId/slides`, ...staff, wrap(async (req, res) => {
    const m = await staffModule(Number(req.params.moduleId));
    if (!m.slides_dir) return res.json({ slides: m.slide_count });
    const count = slideCount(m.slug, m.day_no, 999);
    await pool.query(
      `UPDATE lms_modules SET slides_dir = NULL, slide_count = $2, slides_uploaded_by = NULL, slides_uploaded_at = NULL WHERE id = $1`,
      [m.id, count]
    );
    await rm(path.join(UPLOAD_ROOT, m.slides_dir), { recursive: true, force: true });
    res.json({ slides: count });
  }));

  // Upload an extra file: raw body, X-File-Name (URI-encoded), ?title=…&audience=students|staff
  app.post(`${admin}/materials/:moduleId/resources`, ...staff, rawBody(MAX_RESOURCE), wrap(async (req, res) => {
    const m = await staffModule(Number(req.params.moduleId));
    let fileName = '';
    try {
      fileName = decodeURIComponent(String(req.get('x-file-name') || ''));
    } catch {
      fileName = '';
    }
    fileName = path.basename(fileName).replace(/[\x00-\x1f]/g, '').trim().slice(0, 200);
    const ext = path.extname(fileName).slice(1).toLowerCase();
    if (!fileName || !RESOURCE_TYPES[ext]) {
      throw new HttpError(400, `File type not allowed. Use: ${[...new Set(Object.keys(RESOURCE_TYPES))].join(', ')}.`);
    }
    if (!Buffer.isBuffer(req.body) || !req.body.length) throw new HttpError(400, 'The file is empty.');
    const title = String(req.query.title || '').replace(/\s+/g, ' ').trim().slice(0, 150) || fileName.replace(/\.[^.]+$/, '');
    const audience = req.query.audience === 'staff' ? 'staff' : 'students';
    const stored = `${crypto.randomUUID()}.${ext}`;
    await mkdir(path.join(UPLOAD_ROOT, 'resources'), { recursive: true });
    await writeFile(path.join(UPLOAD_ROOT, 'resources', stored), req.body);
    const { rows } = await pool.query(
      `INSERT INTO lms_resources (module_id, title, file_name, stored_name, mime, size_bytes, audience, uploaded_by)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
      [m.id, title, fileName, stored, RESOURCE_TYPES[ext], req.body.length, audience, req.staff?.name ?? null]
    );
    res.status(201).json({ resource: publicResource(rows[0]) });
  }));

  app.get(`${admin}/resources/:id`, ...staff, wrap(async (req, res) => {
    const { rows } = await pool.query('SELECT * FROM lms_resources WHERE id = $1', [Number(req.params.id)]);
    if (!rows[0]) throw new HttpError(404, 'File not found');
    sendResource(res, rows[0]);
  }));

  app.patch(`${admin}/resources/:id`, ...staff, wrap(async (req, res) => {
    const audience = req.body?.audience;
    const title = typeof req.body?.title === 'string' ? req.body.title.replace(/\s+/g, ' ').trim().slice(0, 150) : null;
    if (audience !== undefined && !['students', 'staff'].includes(audience)) throw new HttpError(400, 'audience must be students or staff');
    const { rows } = await pool.query(
      `UPDATE lms_resources SET audience = COALESCE($2, audience), title = COALESCE(NULLIF($3, ''), title) WHERE id = $1 RETURNING *`,
      [Number(req.params.id), audience ?? null, title]
    );
    if (!rows[0]) throw new HttpError(404, 'File not found');
    res.json({ resource: publicResource(rows[0]) });
  }));

  app.delete(`${admin}/resources/:id`, ...staff, wrap(async (req, res) => {
    const { rows } = await pool.query('DELETE FROM lms_resources WHERE id = $1 RETURNING stored_name', [Number(req.params.id)]);
    if (!rows[0]) throw new HttpError(404, 'File not found');
    await rm(path.join(UPLOAD_ROOT, 'resources', rows[0].stored_name), { force: true });
    res.json({ success: true });
  }));

  // ----- YouTube videos (admin + trainer) -----

  function readVideoFields(body, partial) {
    const out = {};
    if (!partial || body.title !== undefined) {
      const t = String(body.title ?? '').replace(/\s+/g, ' ').trim();
      if (t.length > 200) throw new HttpError(400, 'Title is too long (200 characters max).');
      out.title = t;
    }
    if (body.description !== undefined) {
      const d = String(body.description ?? '').replace(/[ \t]+/g, ' ').trim();
      if (d.length > 500) throw new HttpError(400, 'Description is too long (500 characters max).');
      out.description = d || null;
    }
    if (body.kind !== undefined) {
      if (!VIDEO_KINDS.includes(body.kind)) throw new HttpError(400, 'Unknown video type.');
      out.kind = body.kind;
    }
    if (body.audience !== undefined) {
      if (!['students', 'staff'].includes(body.audience)) throw new HttpError(400, 'audience must be students or staff');
      out.audience = body.audience;
    }
    if (body.hidden !== undefined) out.hidden = body.hidden === true;
    return out;
  }

  // Check a link before saving: video ID, title and channel (for the preview)
  app.post(`${admin}/videos/lookup`, ...staff, wrap(async (req, res) => {
    const id = youtubeId(req.body?.url);
    if (!id) throw new HttpError(400, 'This does not look like a YouTube link. Paste the link from the browser or the Share button.');
    const info = await youtubeInfo(id);
    res.json({ youtubeId: id, title: info?.title ?? '', channel: info?.channel ?? '', checked: Boolean(info) });
  }));

  app.post(`${admin}/materials/:moduleId/videos`, ...staff, wrap(async (req, res) => {
    const m = await staffModule(Number(req.params.moduleId));
    const id = youtubeId(req.body?.url);
    if (!id) throw new HttpError(400, 'This does not look like a YouTube link.');
    const f = readVideoFields(req.body ?? {}, false);
    if (!f.title) {
      const info = await youtubeInfo(id);
      if (!info?.title) throw new HttpError(400, 'Enter a title for the video (YouTube could not be reached to fetch it).');
      f.title = info.title;
    } else {
      await youtubeInfo(id); // still reject private / non-embeddable videos when YouTube can be reached
    }
    const { rows } = await pool.query(
      `INSERT INTO lms_videos (module_id, youtube_id, title, description, kind, audience, hidden, position, added_by)
            VALUES ($1, $2, $3, $4, $5, $6, $7, (SELECT COALESCE(MAX(position), 0) + 1 FROM lms_videos WHERE module_id = $1), $8)
         RETURNING *`,
      [m.id, id, f.title, f.description ?? null, f.kind ?? 'lecture', f.audience ?? 'students', f.hidden ?? false, req.staff?.name ?? null]
    );
    res.status(201).json({ video: publicVideo(rows[0], true) });
  }));

  app.patch(`${admin}/videos/:id`, ...staff, wrap(async (req, res) => {
    const f = readVideoFields(req.body ?? {}, true);
    if (f.title === '') throw new HttpError(400, 'Title cannot be empty.');
    const cols = Object.keys(f);
    if (!cols.length) throw new HttpError(400, 'Nothing to change.');
    const { rows } = await pool.query(
      `UPDATE lms_videos SET ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')}, updated_at = NOW() WHERE id = $1 RETURNING *`,
      [Number(req.params.id), ...cols.map((c) => f[c])]
    );
    if (!rows[0]) throw new HttpError(404, 'Video not found');
    res.json({ video: publicVideo(rows[0], true) });
  }));

  // New order: { ids: [videoId, …] } for one day
  app.post(`${admin}/materials/:moduleId/videos/order`, ...staff, wrap(async (req, res) => {
    const m = await staffModule(Number(req.params.moduleId));
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(Number).filter(Number.isInteger) : [];
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      for (let i = 0; i < ids.length; i += 1) {
        await client.query('UPDATE lms_videos SET position = $3 WHERE id = $1 AND module_id = $2', [ids[i], m.id, i + 1]);
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
    const { rows } = await pool.query('SELECT * FROM lms_videos WHERE module_id = $1 ORDER BY position, id', [m.id]);
    res.json({ videos: rows.map((v) => publicVideo(v, true)) });
  }));

  app.delete(`${admin}/videos/:id`, ...staff, wrap(async (req, res) => {
    const { rows } = await pool.query('DELETE FROM lms_videos WHERE id = $1 RETURNING id, module_id', [Number(req.params.id)]);
    if (!rows[0]) throw new HttpError(404, 'Video not found');
    // Students' "watched" ticks for this video no longer count
    await pool.query('DELETE FROM lms_progress WHERE module_id = $1 AND item_key = $2', [rows[0].module_id, `video${rows[0].id}`]);
    res.json({ success: true });
  }));

  // Who has done what in this day: ticks per student, plus their quiz result
  app.get(`${admin}/materials/:moduleId/progress`, ...staff, wrap(async (req, res) => {
    const m = await staffModule(Number(req.params.moduleId));
    const batch = isBatch(req.query.batch) ? req.query.batch : await defaultBatch({ id: m.course_id, source: m.source });
    const [students, ticks, attempts] = await Promise.all([
      pool.query(
        `SELECT e.id AS enrollment_id, e.registration_id, e.status, st.name, st.phone
           FROM lms_enrollments e JOIN lms_students st ON st.id = e.student_id
          WHERE e.course_id = $1 AND e.batch = $2 AND e.status <> 'withdrawn' ORDER BY st.name`,
        [m.course_id, batch]
      ),
      pool.query(
        `SELECT p.enrollment_id, p.item_key, p.value FROM lms_progress p JOIN lms_enrollments e ON e.id = p.enrollment_id
          WHERE p.module_id = $1 AND e.batch = $2`,
        [m.id, batch]
      ),
      pool.query(
        `SELECT a.enrollment_id, a.score, a.max_score, a.submitted_at FROM lms_attempts a JOIN lms_enrollments e ON e.id = a.enrollment_id
          WHERE a.module_id = $1 AND e.batch = $2`,
        [m.id, batch]
      ),
    ]);
    const byEnrollment = {};
    for (const t of ticks.rows) (byEnrollment[t.enrollment_id] ||= {})[t.item_key] = t.value;
    const quiz = new Map(attempts.rows.map((a) => [a.enrollment_id, a]));
    const sched = await pool.query('SELECT unlocked FROM lms_schedule WHERE batch = $1 AND module_id = $2', [batch, m.id]);
    res.json({
      batch,
      unlocked: Boolean(sched.rows[0]?.unlocked),
      total: progressTotal(m.content, m.slide_count, (await studentVideoIds(pool, [m.id])).get(m.id)),
      videoIds: (await studentVideoIds(pool, [m.id])).get(m.id),
      students: students.rows.map((s) => {
        const a = quiz.get(s.enrollment_id);
        return {
          enrollmentId: s.enrollment_id,
          regNo: s.registration_id ? regNo(s.registration_id) : null,
          name: s.name,
          phone: s.phone,
          status: s.status,
          ticks: byEnrollment[s.enrollment_id] || {},
          quiz: a ? { score: a.submitted_at ? a.score : null, maxScore: a.max_score, submitted: Boolean(a.submitted_at) } : null,
        };
      }),
    });
  }));

  /** Create the student login (if new) and the enrollment. Returns a PIN only when one was generated now. */
  async function enrollRegistration(client, courseId, registrationId) {
    const { rows } = await client.query('SELECT * FROM fc_registrations WHERE id = $1', [registrationId]);
    const reg = rows[0];
    if (!reg) throw new HttpError(404, 'Registration not found');
    if (!reg.admission_paid) throw new HttpError(409, `${regNo(reg.id)}: admission fee is not paid yet`);

    const st = await client.query(
      `INSERT INTO lms_students (phone, name) VALUES ($1, $2)
       ON CONFLICT (phone) DO UPDATE SET updated_at = NOW() RETURNING *`,
      [reg.phone, reg.name]
    );
    const student = st.rows[0];
    let pin = null;
    if (!student.pin_hash) {
      pin = generatePin();
      await client.query('UPDATE lms_students SET pin_hash = $2 WHERE id = $1', [student.id, await hashPin(pin)]);
    }
    // The registration's email becomes the login's email when the login has none yet
    const regEmail = cleanEmail(reg.email);
    if (regEmail && !student.email) {
      const taken = await client.query('SELECT 1 FROM lms_students WHERE lower(email) = $1 AND id <> $2', [regEmail, student.id]);
      if (!taken.rows[0]) await client.query('UPDATE lms_students SET email = $2 WHERE id = $1', [student.id, regEmail]);
    }
    const mailTo = student.email || regEmail || null;
    const enr = await client.query(
      `INSERT INTO lms_enrollments (student_id, course_id, registration_id, batch)
            VALUES ($1, $2, $3, $4)
       ON CONFLICT DO NOTHING RETURNING id`,
      [student.id, courseId, reg.id, reg.batch]
    );
    const enrollmentId =
      enr.rows[0]?.id ??
      (await client.query('SELECT id FROM lms_enrollments WHERE registration_id = $1', [reg.id])).rows[0]?.id;
    return { registrationId: reg.id, regNo: regNo(reg.id), name: reg.name, phone: reg.phone, studentId: student.id, enrollmentId, pin, batch: reg.batch, mailTo, studentEmail: student.email || null };
  }

  app.post(`${admin}/enroll`, ...staff, wrap(async (req, res) => {
    const course = await courseBySlug(req.body?.course);
    const ids = Array.isArray(req.body?.registrationIds) ? req.body.registrationIds : [req.body?.registrationId];
    const clean = [...new Set(ids.map(Number).filter(Number.isInteger))].slice(0, 200);
    if (!clean.length) throw new HttpError(400, 'registrationId(s) required');
    const results = [];
    const errors = [];
    for (const id of clean) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        results.push(await enrollRegistration(client, course.id, id));
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        if (!(error instanceof HttpError)) console.error('Enroll failed for registration', id, error);
        errors.push({ registrationId: id, error: error instanceof HttpError ? error.message : 'Failed' });
      } finally {
        client.release();
      }
    }
    // Login details by email, after the enrollments are saved
    const portal = portalUrl(siteUrl(req));
    for (const r of results) {
      if (r.mailTo) {
        r.emailed = await sendMail(pool, {
          to: r.mailTo,
          kind: 'enrolled',
          ...enrolledMail({ name: r.name, courseTitle: course.title_bn || course.title, batch: r.batch, login: { phone: r.phone, email: r.studentEmail || r.mailTo, pin: r.pin, portalUrl: portal } }),
        });
      }
      delete r.mailTo;
      delete r.studentEmail;
    }
    res.json({ enrolled: results, errors });
  }));

  // New PIN (shown once), clears a lockout and signs the student out everywhere
  app.post(`${admin}/students/:id/pin`, ...staff, wrap(async (req, res) => {
    const id = Number(req.params.id);
    const pin = generatePin();
    const { rows } = await pool.query(
      `UPDATE lms_students SET pin_hash = $2, failed_logins = 0, locked_until = NULL, updated_at = NOW()
        WHERE id = $1 RETURNING id, name, phone, email`,
      [id, await hashPin(pin)]
    );
    if (!rows[0]) throw new HttpError(404, 'Student not found');
    await pool.query('DELETE FROM lms_sessions WHERE student_id = $1', [id]);
    const st = rows[0];
    const emailed = st.email
      ? await sendMail(pool, { to: st.email, kind: 'pin-staff', ...pinByStaffMail({ name: st.name, pin, phone: st.phone, email: st.email, portalUrl: portalUrl(siteUrl(req)) }) })
      : false;
    res.json({ id: st.id, name: st.name, phone: st.phone, pin, emailed, email: st.email ? maskEmail(st.email) : null });
  }));

  app.put(`${admin}/schedule`, ...staff, wrap(async (req, res) => {
    const { batch, moduleId, unlocked, quizOpensAt, quizClosesAt } = req.body ?? {};
    if (!isBatch(batch) || !Number.isInteger(moduleId)) throw new HttpError(400, 'batch and moduleId required');
    const parse = (v) => {
      if (v === null || v === undefined || v === '') return null;
      const d = new Date(v);
      if (Number.isNaN(d.getTime())) throw new HttpError(400, `Invalid date: ${v}`);
      return d.toISOString();
    };
    const opens = parse(quizOpensAt);
    const closes = parse(quizClosesAt);
    if (opens && closes && closes <= opens) throw new HttpError(400, 'Quiz must close after it opens');
    const mod = await pool.query('SELECT id, course_id FROM lms_modules WHERE id = $1', [moduleId]);
    if (!mod.rows[0]) throw new HttpError(404, 'Day not found');
    if (!(await courseBatch(pool, mod.rows[0].course_id, batch))) throw new HttpError(400, `Batch ${batch} does not belong to this course.`);
    const { rows } = await pool.query(
      `INSERT INTO lms_schedule (batch, module_id, unlocked, quiz_opens_at, quiz_closes_at)
            VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (batch, module_id) DO UPDATE SET
            unlocked = EXCLUDED.unlocked, quiz_opens_at = EXCLUDED.quiz_opens_at, quiz_closes_at = EXCLUDED.quiz_closes_at
       RETURNING *`,
      [batch, moduleId, unlocked === true, opens, closes]
    );
    res.json(rows[0]);
  }));

  // Let a student retake a quiz (e.g. power cut). The old attempt is deleted.
  app.delete(`${admin}/attempts/:id`, ...staff, wrap(async (req, res) => {
    const { rowCount } = await pool.query('DELETE FROM lms_attempts WHERE id = $1', [Number(req.params.id)]);
    if (!rowCount) throw new HttpError(404, 'Attempt not found');
    res.json({ success: true });
  }));

  app.post(`${admin}/enrollments/:id/status`, ...staff, wrap(async (req, res) => {
    const status = req.body?.status;
    if (!['active', 'suspended'].includes(status)) throw new HttpError(400, 'status must be active or suspended');
    const { rows } = await pool.query(
      `UPDATE lms_enrollments SET status = CASE WHEN approved_at IS NOT NULL AND $2::text = 'active' THEN 'completed' ELSE $2::text END
        WHERE id = $1 AND status <> 'withdrawn' RETURNING id, status`,
      [Number(req.params.id), status]
    );
    if (!rows[0]) {
      const ex = await pool.query('SELECT status FROM lms_enrollments WHERE id = $1', [Number(req.params.id)]);
      if (ex.rows[0]) throw new HttpError(409, 'This student was withdrawn from the course. An admin can reinstate them.');
      throw new HttpError(404, 'Enrollment not found');
    }
    if (status === 'suspended') {
      await pool.query(
        `DELETE FROM lms_sessions WHERE student_id = (SELECT student_id FROM lms_enrollments WHERE id = $1)
            AND NOT EXISTS (SELECT 1 FROM lms_enrollments WHERE student_id = lms_sessions.student_id AND status <> 'suspended')`,
        [rows[0].id]
      );
    }
    res.json(rows[0]);
  }));

  // Trainer approval of course completion. Issues the certificate right away when the
  // certificate fee is paid; otherwise the approval is saved and the certificate can be
  // issued from the Free Course tab once the fee is collected.
  app.post(`${admin}/enrollments/:id/approve`, ...staff, wrap(async (req, res) => {
    const { rows } = await pool.query(
      `SELECT e.*, r.certificate_paid, r.admission_paid, c.source FROM lms_enrollments e
         JOIN lms_courses c ON c.id = e.course_id
         LEFT JOIN fc_registrations r ON r.id = e.registration_id WHERE e.id = $1`,
      [Number(req.params.id)]
    );
    const e = rows[0];
    if (!e) throw new HttpError(404, 'Enrollment not found');
    if (e.status === 'suspended') throw new HttpError(409, 'Enrollment is suspended');
    if (e.status === 'withdrawn') throw new HttpError(409, 'This student was withdrawn from the course.');

    let certificate = null;
    let certificateNote = null;
    if (e.registration_id && e.certificate_paid) {
      certificate = await issueCertificate(pool, e.registration_id, {
        holderName: req.body?.holderName,
        completedOn: req.body?.completedOn || todayInDhaka(),
      });
    } else if (!e.registration_id && e.source !== 'builtin') {
      // Other courses: the certificate is included in the course fee
      certificate = await issueEnrollmentCertificate(pool, e.id, {
        holderName: req.body?.holderName,
        completedOn: req.body?.completedOn || todayInDhaka(),
      });
    } else {
      certificateNote = e.registration_id
        ? 'Certificate fee (৳100) not paid. Record the payment in the Free Course tab, then issue the certificate there.'
        : 'This course has no website registration linked, so no certificate is issued (certificates are for the free computer course).';
    }
    await pool.query(
      `UPDATE lms_enrollments SET status = 'completed', approved_at = COALESCE(approved_at, NOW()),
              approved_by = COALESCE(approved_by, $2) WHERE id = $1`,
      [e.id, req.staff?.name ?? null]
    );
    res.json({ approved: true, certificateNo: certificate?.certificateNo ?? null, certificateNote });
  }));

  return { requireStudent, requireLmsHeader };
}
