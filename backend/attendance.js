// Attendance: one mark per student (enrollment) per class day — present, late, absent or excused.
// Marks are kept apart from quiz marks; they never change certificates by themselves.

import rateLimit from 'express-rate-limit';
import { HttpError } from './authUtil.js';
import { makeScopeGuard, staffScope, allowsBatch } from './access.js';

export const ATTENDANCE_SCHEMA = `
CREATE TABLE IF NOT EXISTS lms_attendance (
    id SERIAL PRIMARY KEY,
    enrollment_id INT NOT NULL REFERENCES lms_enrollments(id) ON DELETE CASCADE,
    class_date DATE NOT NULL,
    session_id INT REFERENCES class_sessions(id) ON DELETE SET NULL,
    status VARCHAR(10) NOT NULL,
    note VARCHAR(200),
    marked_by VARCHAR(100),
    marked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (enrollment_id, class_date)
);
CREATE INDEX IF NOT EXISTS lms_attendance_date ON lms_attendance (class_date);
`;

export const ATTENDANCE_STATUSES = ['present', 'late', 'absent', 'excused'];
const isDate = (d) => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`));
const todayBd = () => new Date(Date.now() + 6 * 3600e3).toISOString().slice(0, 10);

/** Present + late count as attended; excused days are left out of the percentage. */
export function attendanceSummary(rows) {
  const s = { present: 0, late: 0, absent: 0, excused: 0 };
  for (const r of rows) if (s[r.status] !== undefined) s[r.status] += 1;
  const counted = s.present + s.late + s.absent;
  return { ...s, total: rows.length, percent: counted ? Math.round(((s.present + s.late) / counted) * 100) : null };
}

/** Attendance per enrollment (summary only), for staff lists. */
export async function attendanceByEnrollment(pool, enrollmentIds) {
  if (!enrollmentIds.length) return new Map();
  const { rows } = await pool.query('SELECT enrollment_id, status FROM lms_attendance WHERE enrollment_id = ANY($1)', [enrollmentIds]);
  const groups = new Map();
  for (const r of rows) (groups.get(r.enrollment_id) ?? groups.set(r.enrollment_id, []).get(r.enrollment_id)).push(r);
  return new Map(enrollmentIds.map((id) => [id, attendanceSummary(groups.get(id) ?? [])]));
}

export function registerAttendanceRoutes(app, { pool, requireTrainer, requireStudent }) {
  const limiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 600, standardHeaders: 'draft-7', legacyHeaders: false, message: { error: 'Too many requests. Please try again later.' } });
  const staff = [limiter, requireTrainer, makeScopeGuard(pool)];
  const base = '/api/lms/admin/attendance';

  const wrap = (fn) => async (req, res) => {
    try {
      await fn(req, res);
    } catch (error) {
      if (error instanceof HttpError) return res.status(error.status).json({ error: error.message });
      console.error(`Attendance ${req.method} ${req.path} failed:`, error);
      res.status(500).json({ error: 'Server error. Please try again.' });
    }
  };

  async function checkBatch(req, courseId, batch) {
    if (!Number.isInteger(courseId) || !batch) throw new HttpError(400, 'Choose a course and batch.');
    const ok = (await pool.query('SELECT 1 FROM fc_batches WHERE code = $1 AND course_id = $2', [batch, courseId])).rows[0];
    if (!ok) throw new HttpError(400, 'That batch does not belong to this course.');
    if (!allowsBatch(await staffScope(pool, req), courseId, batch)) throw new HttpError(403, 'This course or batch is not assigned to you. Ask an admin to assign it.');
  }

  const batchStudents = (courseId, batch) =>
    pool.query(
      `SELECT e.id AS enrollment_id, e.status, st.name, st.phone, e.registration_id
         FROM lms_enrollments e JOIN lms_students st ON st.id = e.student_id
        WHERE e.course_id = $1 AND e.batch = $2 AND e.status <> 'withdrawn' ORDER BY st.name`,
      [courseId, batch]
    );

  // One day of a batch: every student with today's mark, the day's classes, and each student's overall %
  app.get(base, ...staff, wrap(async (req, res) => {
    const courseId = Number(req.query.course);
    const batch = String(req.query.batch ?? '');
    await checkBatch(req, courseId, batch);
    const date = isDate(req.query.date) ? req.query.date : todayBd();
    const students = (await batchStudents(courseId, batch)).rows;
    const ids = students.map((s) => s.enrollment_id);
    const [marks, sessions, summary] = await Promise.all([
      pool.query('SELECT enrollment_id, status, note, marked_by, marked_at, session_id FROM lms_attendance WHERE enrollment_id = ANY($1) AND class_date = $2', [ids, date]),
      pool.query(
        `SELECT id, title, starts_at, ends_at, mode, room, cancelled FROM class_sessions
          WHERE course_id = $1 AND batch_code = $2 AND (starts_at AT TIME ZONE 'Asia/Dhaka')::date = $3 ORDER BY starts_at`,
        [courseId, batch, date]
      ),
      attendanceByEnrollment(pool, ids),
    ]);
    const byId = new Map(marks.rows.map((m) => [m.enrollment_id, m]));
    res.json({
      date,
      sessions: sessions.rows.map((s) => ({ id: s.id, title: s.title, startsAt: s.starts_at, endsAt: s.ends_at, mode: s.mode, room: s.room, cancelled: s.cancelled })),
      students: students.map((s) => {
        const m = byId.get(s.enrollment_id);
        return {
          enrollmentId: s.enrollment_id,
          name: s.name,
          phone: s.phone,
          status: m?.status ?? null,
          note: m?.note ?? null,
          markedBy: m?.marked_by ?? null,
          markedAt: m?.marked_at ?? null,
          overall: summary.get(s.enrollment_id),
        };
      }),
    });
  }));

  // Save marks for one day. status null removes a mark.
  app.put(base, ...staff, wrap(async (req, res) => {
    const courseId = Number(req.body?.course);
    const batch = String(req.body?.batch ?? '');
    await checkBatch(req, courseId, batch);
    const date = req.body?.date;
    if (!isDate(date)) throw new HttpError(400, 'Choose the date.');
    if (date > todayBd()) throw new HttpError(400, 'Attendance cannot be taken for a future date.');
    const marks = Array.isArray(req.body?.marks) ? req.body.marks.slice(0, 500) : [];
    if (!marks.length) throw new HttpError(400, 'Nothing to save.');
    let sessionId = req.body?.sessionId ? Number(req.body.sessionId) : null;
    if (sessionId) {
      const s = (await pool.query('SELECT 1 FROM class_sessions WHERE id = $1 AND course_id = $2 AND batch_code = $3', [sessionId, courseId, batch])).rows[0];
      if (!s) sessionId = null;
    }
    const valid = new Set((await batchStudents(courseId, batch)).rows.map((s) => s.enrollment_id));
    const client = await pool.connect();
    let saved = 0;
    let removed = 0;
    try {
      await client.query('BEGIN');
      for (const m of marks) {
        const id = Number(m?.enrollmentId);
        if (!valid.has(id)) continue; // not a student of this batch
        if (m.status === null || m.status === '') {
          removed += (await client.query('DELETE FROM lms_attendance WHERE enrollment_id = $1 AND class_date = $2', [id, date])).rowCount;
          continue;
        }
        if (!ATTENDANCE_STATUSES.includes(m.status)) throw new HttpError(400, 'Status must be present, late, absent or excused.');
        const note = String(m.note ?? '').replace(/\s+/g, ' ').trim().slice(0, 200) || null;
        await client.query(
          `INSERT INTO lms_attendance (enrollment_id, class_date, session_id, status, note, marked_by, marked_at)
                VALUES ($1, $2, $3, $4, $5, $6, NOW())
           ON CONFLICT (enrollment_id, class_date) DO UPDATE
                SET status = EXCLUDED.status, note = EXCLUDED.note, session_id = COALESCE(EXCLUDED.session_id, lms_attendance.session_id),
                    marked_by = EXCLUDED.marked_by, marked_at = NOW()`,
          [id, date, sessionId, m.status, note, req.staff?.name ?? null]
        );
        saved += 1;
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
    res.json({ saved, removed });
  }));

  // Whole batch: per student totals and per day counts
  app.get(`${base}/report`, ...staff, wrap(async (req, res) => {
    const courseId = Number(req.query.course);
    const batch = String(req.query.batch ?? '');
    await checkBatch(req, courseId, batch);
    const students = (await batchStudents(courseId, batch)).rows;
    const ids = students.map((s) => s.enrollment_id);
    const { rows } = await pool.query(
      `SELECT enrollment_id, to_char(class_date, 'YYYY-MM-DD') AS date, status FROM lms_attendance WHERE enrollment_id = ANY($1) ORDER BY class_date`,
      [ids]
    );
    const dates = [...new Set(rows.map((r) => r.date))];
    const grid = {};
    for (const r of rows) (grid[r.enrollment_id] ||= {})[r.date] = r.status;
    res.json({
      dates,
      students: students.map((s) => {
        const marks = grid[s.enrollment_id] || {};
        return { enrollmentId: s.enrollment_id, name: s.name, phone: s.phone, marks, ...attendanceSummary(Object.values(marks).map((status) => ({ status }))) };
      }),
      days: dates.map((d) => {
        const day = rows.filter((r) => r.date === d);
        return { date: d, ...attendanceSummary(day) };
      }),
    });
  }));

  // ----- student: own attendance per course -----
  app.get('/api/lms/me/attendance', requireStudent, wrap(async (req, res) => {
    res.json({ courses: await studentAttendance(pool, req.student.id) });
  }));
}

/** A student's attendance for each running course (summary + day list). */
export async function studentAttendance(pool, studentId) {
  const { rows } = await pool.query(
    `SELECT e.id AS enrollment_id, c.title, c.title_bn, e.batch, to_char(a.class_date, 'YYYY-MM-DD') AS date, a.status, a.note
       FROM lms_enrollments e JOIN lms_courses c ON c.id = e.course_id
       LEFT JOIN lms_attendance a ON a.enrollment_id = e.id
      WHERE e.student_id = $1 AND e.status NOT IN ('suspended', 'withdrawn')
      ORDER BY e.id, a.class_date DESC`,
    [studentId]
  );
  const map = new Map();
  for (const r of rows) {
    const c = map.get(r.enrollment_id) ?? map.set(r.enrollment_id, { enrollmentId: r.enrollment_id, course: { title: r.title, titleBn: r.title_bn }, batch: r.batch, records: [] }).get(r.enrollment_id);
    if (r.date) c.records.push({ date: r.date, status: r.status, note: r.note });
  }
  return [...map.values()].map((c) => ({ ...c, summary: attendanceSummary(c.records) }));
}
