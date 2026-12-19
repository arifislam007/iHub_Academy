// Class routine: when each batch has class, where (room) or how (online meeting link), and who teaches.
// Times are entered and shown in Bangladesh time. Repeating classes share a series id.

import crypto from 'node:crypto';
import rateLimit from 'express-rate-limit';
import { HttpError } from './authUtil.js';
import { makeScopeGuard, staffScope, allowsBatch } from './access.js';

export const ROUTINE_SCHEMA = `
CREATE TABLE IF NOT EXISTS class_sessions (
    id SERIAL PRIMARY KEY,
    course_id INT NOT NULL REFERENCES lms_courses(id) ON DELETE CASCADE,
    batch_code VARCHAR(20) NOT NULL,
    module_id INT REFERENCES lms_modules(id) ON DELETE SET NULL,
    title VARCHAR(150),
    starts_at TIMESTAMPTZ NOT NULL,
    ends_at TIMESTAMPTZ NOT NULL,
    mode VARCHAR(10) NOT NULL DEFAULT 'onsite',
    room VARCHAR(100),
    meeting_url VARCHAR(500),
    trainer_id INT REFERENCES staff_users(id) ON DELETE SET NULL,
    series_id VARCHAR(40),
    cancelled BOOLEAN NOT NULL DEFAULT FALSE,
    note VARCHAR(300),
    created_by VARCHAR(100),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS class_sessions_batch ON class_sessions (course_id, batch_code, starts_at);
CREATE INDEX IF NOT EXISTS class_sessions_start ON class_sessions (starts_at);
CREATE INDEX IF NOT EXISTS class_sessions_series ON class_sessions (series_id);
`;

const MAX_SERIES = 120;
const isDate = (d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`));
const isTime = (t) => typeof t === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(t);
/** "2027-01-05" + "18:30" in Bangladesh time */
const bdTime = (date, time) => new Date(`${date}T${time}:00+06:00`);
const bdDate = (d) => new Date(d.getTime() + 6 * 3600e3).toISOString().slice(0, 10);

function cleanText(v, max) {
  const s = String(v ?? '').replace(/\s+/g, ' ').trim();
  return s ? s.slice(0, max) : null;
}

function cleanUrl(v) {
  const s = String(v ?? '').trim();
  if (!s) return null;
  let u;
  try {
    u = new URL(s);
  } catch {
    throw new HttpError(400, 'The meeting link is not a valid web address (it should start with https://).');
  }
  if (u.protocol !== 'https:') throw new HttpError(400, 'The meeting link must start with https://');
  return u.toString().slice(0, 500);
}

const publicSession = (r, { forStudent = false } = {}) => ({
  id: r.id,
  courseId: r.course_id,
  courseTitle: r.course_title ?? null,
  courseTitleBn: r.course_title_bn ?? null,
  batch: r.batch_code,
  moduleId: r.module_id,
  day: r.day_no ?? null,
  dayTitle: r.day_title ?? null,
  title: r.title,
  startsAt: r.starts_at,
  endsAt: r.ends_at,
  mode: r.mode,
  room: r.room,
  meetingUrl: r.meeting_url,
  trainerId: forStudent ? undefined : r.trainer_id,
  trainer: r.trainer_name ?? null,
  seriesId: forStudent ? undefined : r.series_id,
  cancelled: r.cancelled,
  note: r.note,
});

const SELECT = `
  SELECT s.*, c.title AS course_title, c.title_bn AS course_title_bn, m.day_no, m.title_bn AS day_title, u.name AS trainer_name
    FROM class_sessions s JOIN lms_courses c ON c.id = s.course_id
    LEFT JOIN lms_modules m ON m.id = s.module_id
    LEFT JOIN staff_users u ON u.id = s.trainer_id`;

export function registerRoutineRoutes(app, { pool, requireTrainer, requireStudent }) {
  const limiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 400, standardHeaders: 'draft-7', legacyHeaders: false, message: { error: 'Too many requests. Please try again later.' } });
  const staff = [limiter, requireTrainer, makeScopeGuard(pool)];
  const base = '/api/lms/admin/sessions';

  const wrap = (fn) => async (req, res) => {
    try {
      await fn(req, res);
    } catch (error) {
      if (error instanceof HttpError) return res.status(error.status).json({ error: error.message });
      console.error(`Routine ${req.method} ${req.path} failed:`, error);
      res.status(500).json({ error: 'Server error. Please try again.' });
    }
  };

  /** Checks the fields of one class (create or edit). */
  async function readFields(body, existing = null) {
    const courseId = existing ? existing.course_id : Number(body?.courseId);
    const batch = existing ? existing.batch_code : String(body?.batch ?? '').trim();
    if (!existing) {
      const ok = (await pool.query('SELECT 1 FROM fc_batches WHERE code = $1 AND course_id = $2', [batch, courseId])).rows[0];
      if (!ok) throw new HttpError(400, 'Choose a batch of this course.');
    }
    const date = body?.date ?? (existing ? bdDate(new Date(existing.starts_at)) : null);
    const start = body?.start;
    const end = body?.end;
    if (!isDate(date)) throw new HttpError(400, 'Choose the date.');
    if (!isTime(start) || !isTime(end)) throw new HttpError(400, 'Enter start and end times (e.g. 18:00).');
    if (end <= start) throw new HttpError(400, 'The class must end after it starts.');
    const mode = body?.mode === 'online' ? 'online' : 'onsite';
    const meetingUrl = mode === 'online' ? cleanUrl(body?.meetingUrl) : null;
    let moduleId = body?.moduleId ? Number(body.moduleId) : null;
    if (moduleId) {
      const m = (await pool.query('SELECT 1 FROM lms_modules WHERE id = $1 AND course_id = $2', [moduleId, courseId])).rows[0];
      if (!m) moduleId = null;
    }
    let trainerId = body?.trainerId ? Number(body.trainerId) : null;
    if (trainerId) {
      const t = (await pool.query('SELECT 1 FROM staff_users WHERE id = $1 AND active', [trainerId])).rows[0];
      if (!t) throw new HttpError(400, 'Choose an active staff member as the trainer.');
    }
    return {
      courseId,
      batch,
      date,
      start,
      end,
      mode,
      room: mode === 'onsite' ? cleanText(body?.room, 100) : null,
      meetingUrl,
      moduleId,
      trainerId,
      title: cleanText(body?.title, 150),
      note: cleanText(body?.note, 300),
    };
  }

  // ----- staff -----

  // Classes of one course/batch (or every course the staff member may see) between two dates
  app.get(base, ...staff, wrap(async (req, res) => {
    const scope = await staffScope(pool, req);
    const from = isDate(req.query.from) ? req.query.from : bdDate(new Date(Date.now() - 7 * 86400e3));
    const to = isDate(req.query.to) ? req.query.to : bdDate(new Date(Date.now() + 35 * 86400e3));
    const params = [bdTime(from, '00:00'), new Date(bdTime(to, '00:00').getTime() + 86400e3)];
    let where = 's.starts_at >= $1 AND s.starts_at < $2';
    if (req.query.course) {
      params.push(Number(req.query.course));
      where += ` AND s.course_id = $${params.length}`;
    }
    if (req.query.batch) {
      params.push(String(req.query.batch));
      where += ` AND s.batch_code = $${params.length}`;
    }
    const { rows } = await pool.query(`${SELECT} WHERE ${where} ORDER BY s.starts_at LIMIT 1000`, params);
    const trainers = await pool.query(`SELECT id, name, role FROM staff_users WHERE active ORDER BY name`);
    res.json({
      from,
      to,
      sessions: rows.filter((r) => allowsBatch(scope, r.course_id, r.batch_code)).map((r) => publicSession(r)),
      trainers: trainers.rows,
    });
  }));

  // Add a class; repeat it on chosen weekdays until a date (one series)
  app.post(base, ...staff, wrap(async (req, res) => {
    const f = await readFields(req.body);
    const scope = await staffScope(pool, req);
    if (!allowsBatch(scope, f.courseId, f.batch)) throw new HttpError(403, 'This course or batch is not assigned to you. Ask an admin to assign it.');
    const dates = [f.date];
    const weekdays = Array.isArray(req.body?.repeatWeekdays) ? [...new Set(req.body.repeatWeekdays.map(Number).filter((d) => d >= 0 && d <= 6))] : [];
    const until = req.body?.repeatUntil;
    if (weekdays.length) {
      if (!isDate(until) || until < f.date) throw new HttpError(400, 'Choose the last date for the repeating classes.');
      const end = new Date(`${until}T00:00:00Z`);
      for (let d = new Date(`${f.date}T00:00:00Z`); d <= end; d = new Date(d.getTime() + 86400e3)) {
        const iso = d.toISOString().slice(0, 10);
        if (iso !== f.date && weekdays.includes(d.getUTCDay())) dates.push(iso);
        if (dates.length > MAX_SERIES) throw new HttpError(400, `That makes more than ${MAX_SERIES} classes. Choose an earlier last date.`);
      }
    }
    const series = dates.length > 1 ? crypto.randomUUID() : null;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      for (const d of dates) {
        await client.query(
          `INSERT INTO class_sessions (course_id, batch_code, module_id, title, starts_at, ends_at, mode, room, meeting_url, trainer_id, series_id, note, created_by)
                VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
          // Only the first class is linked to the chosen course day
          [f.courseId, f.batch, d === f.date ? f.moduleId : null, f.title, bdTime(d, f.start), bdTime(d, f.end), f.mode, f.room, f.meetingUrl, f.trainerId, series, f.note, req.staff?.name ?? null]
        );
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
    res.status(201).json({ created: dates.length, seriesId: series });
  }));

  // Edit one class; with applyTo = "following", also the later classes of its series (time, place, trainer)
  app.patch(`${base}/:id`, ...staff, wrap(async (req, res) => {
    const id = Number(req.params.id);
    const s = (await pool.query('SELECT * FROM class_sessions WHERE id = $1', [id])).rows[0];
    if (!s) throw new HttpError(404, 'Class not found.');
    const f = await readFields(req.body, s);
    await pool.query(
      `UPDATE class_sessions SET module_id = $2, title = $3, starts_at = $4, ends_at = $5, mode = $6, room = $7, meeting_url = $8,
              trainer_id = $9, note = $10, updated_at = NOW() WHERE id = $1`,
      [id, f.moduleId, f.title, bdTime(f.date, f.start), bdTime(f.date, f.end), f.mode, f.room, f.meetingUrl, f.trainerId, f.note]
    );
    let updated = 1;
    if (req.body?.applyTo === 'following' && s.series_id) {
      // Same times of day, place and trainer for every later class in the series (their dates stay)
      const r = await pool.query(
        `UPDATE class_sessions SET
                starts_at = ((starts_at AT TIME ZONE 'Asia/Dhaka')::date + $3::time) AT TIME ZONE 'Asia/Dhaka',
                ends_at = ((starts_at AT TIME ZONE 'Asia/Dhaka')::date + $4::time) AT TIME ZONE 'Asia/Dhaka',
                mode = $5, room = $6, meeting_url = $7, trainer_id = $8, title = $9, updated_at = NOW()
          WHERE series_id = $1 AND starts_at > $2 AND id <> $10`,
        [s.series_id, s.starts_at, f.start, f.end, f.mode, f.room, f.meetingUrl, f.trainerId, f.title, id]
      );
      updated += r.rowCount;
    }
    res.json({ updated });
  }));

  // Cancel or restore a class (students see it as cancelled)
  app.post(`${base}/:id/cancel`, ...staff, wrap(async (req, res) => {
    const cancelled = req.body?.cancelled !== false;
    const { rows } = await pool.query('UPDATE class_sessions SET cancelled = $2, updated_at = NOW() WHERE id = $1 RETURNING id', [Number(req.params.id), cancelled]);
    if (!rows[0]) throw new HttpError(404, 'Class not found.');
    res.json({ cancelled });
  }));

  // Delete a class; with applyTo = "following", also the later classes of its series
  app.delete(`${base}/:id`, ...staff, wrap(async (req, res) => {
    const id = Number(req.params.id);
    const s = (await pool.query('SELECT * FROM class_sessions WHERE id = $1', [id])).rows[0];
    if (!s) throw new HttpError(404, 'Class not found.');
    let deleted;
    if (req.query.applyTo === 'following' && s.series_id) {
      deleted = (await pool.query('DELETE FROM class_sessions WHERE series_id = $1 AND starts_at >= $2', [s.series_id, s.starts_at])).rowCount;
    } else {
      deleted = (await pool.query('DELETE FROM class_sessions WHERE id = $1', [id])).rowCount;
    }
    res.json({ deleted });
  }));

  // ----- student -----

  // Classes of the student's running courses (their own batch) between two dates
  app.get('/api/lms/me/routine', requireStudent, wrap(async (req, res) => {
    const from = isDate(req.query.from) ? req.query.from : bdDate(new Date());
    const to = isDate(req.query.to) ? req.query.to : bdDate(new Date(Date.now() + 30 * 86400e3));
    const { rows } = await pool.query(
      `${SELECT}
         JOIN lms_enrollments e ON e.course_id = s.course_id AND e.batch = s.batch_code
        WHERE e.student_id = $1 AND e.status NOT IN ('suspended', 'withdrawn')
          AND s.starts_at >= $2 AND s.starts_at < $3
        ORDER BY s.starts_at LIMIT 500`,
      [req.student.id, bdTime(from, '00:00'), new Date(bdTime(to, '00:00').getTime() + 86400e3)]
    );
    res.json({ from, to, sessions: rows.map((r) => publicSession(r, { forStudent: true })) });
  }));
}

/** Next classes for the student dashboard (within 7 days, not yet ended). */
export async function upcomingClasses(pool, studentId, limit = 5) {
  const { rows } = await pool.query(
    `${SELECT}
       JOIN lms_enrollments e ON e.course_id = s.course_id AND e.batch = s.batch_code
      WHERE e.student_id = $1 AND e.status NOT IN ('suspended', 'withdrawn')
        AND s.ends_at > NOW() AND s.starts_at < NOW() + INTERVAL '7 days'
      ORDER BY s.starts_at LIMIT $2`,
    [studentId, limit]
  );
  return rows.map((r) => publicSession(r, { forStudent: true }));
}
