// Which courses (and batches) a trainer may work with.
//
// Rules (so nothing changes for existing accounts):
//  - Admins always see everything.
//  - A trainer with no assignments also sees everything, as before.
//  - Once an admin assigns courses to a trainer, the trainer only sees those courses — and,
//    when an assignment names a batch, only that batch of the course.

import { HttpError } from './authUtil.js';

export const ACCESS_SCHEMA = `
CREATE TABLE IF NOT EXISTS staff_course_access (
    id SERIAL PRIMARY KEY,
    staff_id INT NOT NULL REFERENCES staff_users(id) ON DELETE CASCADE,
    course_id INT NOT NULL REFERENCES lms_courses(id) ON DELETE CASCADE,
    batch_code VARCHAR(20),
    created_by VARCHAR(100),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS staff_course_access_key ON staff_course_access (staff_id, course_id, COALESCE(batch_code, ''));
CREATE INDEX IF NOT EXISTS staff_course_access_staff ON staff_course_access (staff_id);

-- Staff profile
ALTER TABLE staff_users ADD COLUMN IF NOT EXISTS phone VARCHAR(20);
ALTER TABLE staff_users ADD COLUMN IF NOT EXISTS email VARCHAR(254);
ALTER TABLE staff_users ADD COLUMN IF NOT EXISTS photo_file VARCHAR(80);
`;

/**
 * The trainer's scope: null = everything; otherwise Map(courseId → Set of batch codes, or null for all batches).
 * Cached on the request.
 */
export async function staffScope(pool, req) {
  if (req.scope !== undefined) return req.scope;
  const staff = req.staff;
  if (!staff || staff.role === 'admin') return (req.scope = null);
  const { rows } = await pool.query('SELECT course_id, batch_code FROM staff_course_access WHERE staff_id = $1', [staff.id]);
  if (!rows.length) return (req.scope = null);
  const map = new Map();
  for (const r of rows) {
    if (r.batch_code === null) map.set(r.course_id, null);
    else if (map.get(r.course_id) !== null) (map.get(r.course_id) ?? map.set(r.course_id, new Set()).get(r.course_id)).add(r.batch_code);
  }
  return (req.scope = map);
}

export function allowsCourse(scope, courseId) {
  return scope === null || scope.has(Number(courseId));
}

export function allowsBatch(scope, courseId, batch) {
  if (scope === null) return true;
  if (!scope.has(Number(courseId))) return false;
  const set = scope.get(Number(courseId));
  return set === null || (batch !== null && batch !== undefined && set.has(batch));
}

/** Keep only the batches the trainer may see. */
export const filterBatches = (scope, courseId, batches) => (scope === null ? batches : batches.filter((b) => allowsBatch(scope, courseId, b)));

const deny = () => new HttpError(403, 'This course or batch is not assigned to you. Ask an admin to assign it.');
const P = '/api/lms/admin';
const isBatch = (b) => typeof b === 'string' && /^[\w-]{1,20}$/.test(b);

/**
 * Route guard for staff routes (placed after the staff login check). Works out which course and
 * batch the request touches and refuses anything outside a limited trainer's assignments.
 * Routes it does not know are refused for limited trainers (safe by default).
 */
export function makeScopeGuard(pool) {
  const one = async (sql, params) => (await pool.query(sql, params)).rows[0] ?? null;
  const courseOfModule = (id) => one('SELECT course_id FROM lms_modules WHERE id = $1', [Number(id)]);
  const courseBySlug = (slug) => one('SELECT id AS course_id FROM lms_courses WHERE slug = $1', [String(slug || 'basic-computer-7d')]);

  // When a page asks without a batch and the trainer only has some batches, start on one of theirs
  async function pickBatch(req, scope, courseId) {
    if (isBatch(req.query.batch)) {
      if (!allowsBatch(scope, courseId, req.query.batch)) throw deny();
      return;
    }
    const set = scope.get(Number(courseId));
    if (set === null) return;
    const mine = [...set];
    const cur = await one(
      'SELECT code FROM fc_batches WHERE course_id = $1 AND code = ANY($2) ORDER BY is_current DESC, start_date DESC NULLS LAST LIMIT 1',
      [courseId, mine]
    );
    req.query.batch = cur?.code ?? mine[0];
  }

  /** Enrollment-based checks: course and batch of one enrollment. */
  const enrollmentCheck = async (scope, enrollmentId) => {
    const e = await one('SELECT course_id, batch FROM lms_enrollments WHERE id = $1', [Number(enrollmentId)]);
    return e ? allowsBatch(scope, e.course_id, e.batch) : true; // a missing row gets the route's own 404
  };

  // A limited trainer may change notices for their own courses/batches only (not ones for everyone)
  const noticeCheck = async (req, scope) => {
    const n = await one('SELECT audience, course_id, batch_code FROM notices WHERE id = $1', [Number(req.params.id)]);
    if (!n) return true;
    if (n.audience === 'all') return false;
    return n.audience === 'course' ? allowsCourse(scope, n.course_id) && scope.get(Number(n.course_id)) === null : allowsBatch(scope, n.course_id, n.batch_code);
  };

  // Changing or deleting an assignment for every batch needs the whole course; viewing/grading is filtered per batch
  const assignmentCheck = async (req, scope, strict) => {
    const a = await one('SELECT course_id, batch_code FROM assignments WHERE id = $1', [Number(req.params.id)]);
    if (!a) return true;
    if (a.batch_code) return allowsBatch(scope, a.course_id, a.batch_code);
    return strict ? allowsCourse(scope, a.course_id) && scope.get(Number(a.course_id)) === null : allowsCourse(scope, a.course_id);
  };

  const routes = {
    // lists: the route filters them
    [`${P}/courses`]: async () => true,
    [`${P}/videos/lookup`]: async () => true,
    [`${P}/templates/:kind`]: async () => true,
    [`${P}/sessions`]: async () => true,
    // one course
    [`${P}/courses/:id`]: async (req, scope) => allowsCourse(scope, req.params.id),
    [`${P}/courses/:id/orders`]: async (req, scope) => allowsCourse(scope, req.params.id),
    [`${P}/courses/:id/students`]: async (req, scope) => allowsBatch(scope, req.params.id, req.body?.batch),
    [`${P}/overview`]: async (req, scope) => {
      const c = await courseBySlug(req.query.course);
      if (!c) return true;
      if (!allowsCourse(scope, c.course_id)) return false;
      await pickBatch(req, scope, c.course_id);
      return true;
    },
    [`${P}/materials`]: async (req, scope) => {
      const c = await courseBySlug(req.query.course);
      return !c || allowsCourse(scope, c.course_id);
    },
    [`${P}/materials/:moduleId/progress`]: async (req, scope) => {
      const m = await courseOfModule(req.params.moduleId);
      if (!m) return true;
      if (!allowsCourse(scope, m.course_id)) return false;
      await pickBatch(req, scope, m.course_id);
      return true;
    },
    [`${P}/questions/:id`]: async (req, scope) => {
      const q = await one('SELECT course_id FROM lms_questions WHERE id = $1', [Number(req.params.id)]);
      return !q || allowsCourse(scope, q.course_id);
    },
    [`${P}/resources/:id`]: async (req, scope) => {
      const r = await one('SELECT m.course_id FROM lms_resources r JOIN lms_modules m ON m.id = r.module_id WHERE r.id = $1', [Number(req.params.id)]);
      return !r || allowsCourse(scope, r.course_id);
    },
    [`${P}/videos/:id`]: async (req, scope) => {
      const v = await one('SELECT m.course_id FROM lms_videos v JOIN lms_modules m ON m.id = v.module_id WHERE v.id = $1', [Number(req.params.id)]);
      return !v || allowsCourse(scope, v.course_id);
    },
    [`${P}/enroll`]: async (req, scope) => {
      const c = await courseBySlug(req.body?.course);
      if (!c || !allowsCourse(scope, c.course_id)) return !c;
      const ids = (Array.isArray(req.body?.registrationIds) ? req.body.registrationIds : [req.body?.registrationId]).map(Number).filter(Number.isInteger);
      const { rows } = await pool.query('SELECT DISTINCT batch FROM fc_registrations WHERE id = ANY($1)', [ids]);
      return rows.every((r) => allowsBatch(scope, c.course_id, r.batch));
    },
    [`${P}/students/:id/pin`]: async (req, scope) => {
      const { rows } = await pool.query(`SELECT course_id, batch FROM lms_enrollments WHERE student_id = $1`, [Number(req.params.id)]);
      return rows.some((e) => allowsBatch(scope, e.course_id, e.batch));
    },
    [`${P}/schedule`]: async (req, scope) => {
      const m = await courseOfModule(req.body?.moduleId);
      return !m || allowsBatch(scope, m.course_id, req.body?.batch);
    },
    [`${P}/attempts/:id`]: async (req, scope) => {
      const a = await one('SELECT enrollment_id FROM lms_attempts WHERE id = $1', [Number(req.params.id)]);
      return !a || enrollmentCheck(scope, a.enrollment_id);
    },
    [`${P}/enrollments/:id/status`]: async (req, scope) => enrollmentCheck(scope, req.params.id),
    [`${P}/enrollments/:id/approve`]: async (req, scope) => enrollmentCheck(scope, req.params.id),
    // assignments: the list/create check course and batch inside the route
    [`${P}/assignments`]: async () => true,
    [`${P}/assignments/:id`]: async (req, scope) => assignmentCheck(req, scope, req.method !== 'GET'),
    [`${P}/assignments/:id/submissions`]: async (req, scope) => assignmentCheck(req, scope, false),
    [`${P}/assignments/:id/submissions/:sid/grade`]: async (req, scope) => assignmentCheck(req, scope, false),
    [`${P}/assignments/:id/submissions/:sid/files/:fid`]: async (req, scope) => assignmentCheck(req, scope, false),
    // discussion: every route checks the thread's course/batch itself
    [`${P}/discussion`]: async () => true,
    [`${P}/discussion/:id`]: async () => true,
    [`${P}/discussion/:id/posts`]: async () => true,
    [`${P}/discussion/:id/posts/:pid`]: async () => true,
    // attendance and notices check the course/batch inside the route (body or query)
    [`${P}/attendance`]: async () => true,
    [`${P}/attendance/report`]: async () => true,
    [`${P}/notices`]: async () => true,
    [`${P}/notices/:id`]: async (req, scope) => noticeCheck(req, scope),
    [`${P}/notices/:id/email`]: async (req, scope) => noticeCheck(req, scope),
    [`${P}/sessions/:id/cancel`]: async (req, scope) => {
      const s = await one('SELECT course_id, batch_code FROM class_sessions WHERE id = $1', [Number(req.params.id)]);
      return !s || allowsBatch(scope, s.course_id, s.batch_code);
    },
    [`${P}/sessions/:id`]: async (req, scope) => {
      const s = await one('SELECT course_id, batch_code FROM class_sessions WHERE id = $1', [Number(req.params.id)]);
      return !s || allowsBatch(scope, s.course_id, s.batch_code);
    },
  };

  return async (req, res, next) => {
    try {
      const scope = await staffScope(pool, req);
      if (scope === null) return next();
      const path = req.route?.path;
      let check = routes[path];
      // Any other "one day" route (/materials/:moduleId/...): the day's course
      if (!check && req.params?.moduleId !== undefined) {
        check = async (r, s) => {
          const m = await courseOfModule(r.params.moduleId);
          return !m || allowsCourse(s, m.course_id);
        };
      }
      if (!check) {
        console.warn(`Scope guard: no rule for ${req.method} ${path}; refused for a course-limited trainer`);
        throw deny();
      }
      if (!(await check(req, scope))) throw deny();
      next();
    } catch (error) {
      if (error instanceof HttpError) return res.status(error.status).json({ error: error.message });
      console.error('Scope check failed:', error);
      res.status(500).json({ error: 'Server error. Please try again.' });
    }
  };
}
