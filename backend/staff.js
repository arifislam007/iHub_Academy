// Staff portal accounts: username + password login with roles.
//   admin   — everything (registrations, payments, certificates, contacts, LMS, staff accounts)
//   trainer — LMS only (days & quiz windows, students' results, PINs, completion approval)
//
// The ADMIN_KEY from .env is NOT accepted for normal staff work any more. It is only used
// to create the very first admin account (POST /api/staff/setup) and as an emergency way
// to reset an admin's password (POST /api/staff/recover).
import rateLimit from 'express-rate-limit';
import { sha256, newToken, hashSecret, checkSecret, readCookie, makeCookie, HttpError } from './authUtil.js';
import { currentBatch } from './batches.js';
import crypto from 'node:crypto';
import path from 'node:path';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import express from 'express';
import { UPLOAD_ROOT } from './lms.js';
import { staffScope, allowsBatch } from './access.js';
import { unansweredCount } from './discussion.js';
import { cleanEmail } from './mailer.js';

const STAFF_PHOTO_DIR = path.join(UPLOAD_ROOT, 'staff');
const photoUrl = (u) => (u.photo_file ? `/api/staff/photo/${u.id}?v=${u.photo_file.slice(0, 8)}` : null);

const COOKIE = 'staff_sid';
const SESSION_HOURS = 12;
const MAX_FAILED = 5;
const LOCK_MINUTES = 15;
// accounts: payments only (registrations, dues, cash, money reports)
export const ROLES = ['admin', 'trainer', 'accounts'];

export const STAFF_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS staff_users (
    id SERIAL PRIMARY KEY,
    username VARCHAR(40) NOT NULL UNIQUE,
    name VARCHAR(100) NOT NULL,
    role VARCHAR(10) NOT NULL DEFAULT 'trainer',
    password_hash VARCHAR(200) NOT NULL,
    active BOOLEAN NOT NULL DEFAULT TRUE,
    failed_logins INT NOT NULL DEFAULT 0,
    locked_until TIMESTAMPTZ,
    last_login_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS staff_sessions (
    token_hash CHAR(64) PRIMARY KEY,
    staff_id INT NOT NULL REFERENCES staff_users(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_staff_sessions_staff ON staff_sessions(staff_id);
`;

const cleanUsername = (u) => (typeof u === 'string' ? u.trim().toLowerCase() : '');
const validUsername = (u) => /^[a-z0-9._-]{3,40}$/.test(u);
const cleanName = (n) => (typeof n === 'string' ? n.replace(/\s+/g, ' ').trim() : '');

function checkPassword(p) {
  if (typeof p !== 'string' || p.length < 8) throw new HttpError(400, 'Password must be at least 8 characters.');
  if (p.length > 200) throw new HttpError(400, 'Password is too long.');
}

const publicUser = (u) => ({
  id: u.id, username: u.username, name: u.name, role: u.role, active: u.active,
  phone: u.phone ?? null, email: u.email ?? null, photoUrl: photoUrl(u),
  lastLoginAt: u.last_login_at, createdAt: u.created_at,
});

/** A staff member's assigned courses (and batches), for the staff list and "my courses". */
async function accessList(pool, staffId) {
  const { rows } = await pool.query(
    `SELECT a.id, a.course_id, a.batch_code, c.title, c.title_bn, c.slug
       FROM staff_course_access a JOIN lms_courses c ON c.id = a.course_id
      WHERE a.staff_id = $1 ORDER BY c.title, a.batch_code NULLS FIRST`,
    [staffId]
  );
  return rows.map((r) => ({ id: r.id, courseId: r.course_id, courseTitle: r.title, courseSlug: r.slug, batch: r.batch_code }));
}

/**
 * @param {{ pool: import('pg').Pool, checkAdminKey: (req) => boolean }} deps
 */
export function createStaffAuth({ pool, checkAdminKey }) {
  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, limit: 30, standardHeaders: 'draft-7', legacyHeaders: false,
    message: { error: 'Too many login attempts. Try again in 15 minutes.' },
  });
  const keyLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: 'draft-7', legacyHeaders: false,
    message: { error: 'Too many attempts. Try again later.' },
  });
  const staffLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, limit: 600, standardHeaders: 'draft-7', legacyHeaders: false,
    message: { error: 'Too many requests. Please try again shortly.' },
  });

  const wrap = (fn) => async (req, res, next) => {
    try {
      await fn(req, res, next);
    } catch (error) {
      if (error instanceof HttpError) return res.status(error.status).json({ error: error.message });
      console.error(`Staff ${req.method} ${req.path} failed:`, error);
      res.status(500).json({ error: 'Server error. Please try again.' });
    }
  };

  async function startSession(req, res, user) {
    const token = newToken();
    await pool.query(
      `INSERT INTO staff_sessions (token_hash, staff_id, expires_at) VALUES ($1, $2, NOW() + make_interval(hours => $3))`,
      [sha256(token), user.id, SESSION_HOURS]
    );
    await pool.query(
      'UPDATE staff_users SET failed_logins = 0, locked_until = NULL, last_login_at = NOW() WHERE id = $1',
      [user.id]
    );
    await pool.query('DELETE FROM staff_sessions WHERE staff_id = $1 AND expires_at < NOW()', [user.id]);
    res.setHeader('Set-Cookie', makeCookie(req, { name: COOKIE, value: token, path: '/api', maxAge: SESSION_HOURS * 3600, sameSite: 'Strict' }));
  }

  /**
   * Route guard. Staff requests carry the session cookie; state-changing ones must also send
   * "X-Staff: 1", which cross-site pages cannot add without a CORS preflight (refused here).
   */
  function requireStaff(roles = ['admin']) {
    return async (req, res, next) => {
      try {
        const token = readCookie(req, COOKIE);
        if (!token || token.length > 100) return res.status(401).json({ error: 'Please sign in.' });
        const tokenHash = sha256(token);
        const { rows } = await pool.query(
          `SELECT u.id, u.username, u.name, u.role FROM staff_sessions s JOIN staff_users u ON u.id = s.staff_id
            WHERE s.token_hash = $1 AND s.expires_at > NOW() AND u.active`,
          [tokenHash]
        );
        if (!rows[0]) return res.status(401).json({ error: 'Your session has ended. Please sign in again.' });
        if (req.method !== 'GET' && req.get('x-staff') !== '1') return res.status(403).json({ error: 'Forbidden' });
        if (!roles.includes(rows[0].role)) return res.status(403).json({ error: 'Your account does not have access to this.' });
        req.staff = rows[0];
        req.staffSession = tokenHash;
        pool
          .query(`UPDATE staff_sessions SET last_seen_at = NOW() WHERE token_hash = $1 AND last_seen_at < NOW() - INTERVAL '5 minutes'`, [tokenHash])
          .catch(() => {});
        next();
      } catch (error) {
        console.error('Staff session check failed:', error);
        res.status(500).json({ error: 'Server error. Please try again.' });
      }
    };
  }

  const anyStaff = requireStaff(ROLES);
  const adminOnly = requireStaff(['admin']);

  function registerRoutes(app) {
    app.use('/api/staff', staffLimiter);

    // Is there an account yet? (the login page shows "create the first admin" when not)
    app.get('/api/staff/setup', wrap(async (req, res) => {
      const { rows } = await pool.query('SELECT COUNT(*)::int AS n FROM staff_users');
      res.json({ needsSetup: rows[0].n === 0 });
    }));

    // First admin account, proven with the ADMIN_KEY from the server's .env
    app.post('/api/staff/setup', keyLimiter, wrap(async (req, res) => {
      if (req.get('x-staff') !== '1') throw new HttpError(403, 'Forbidden');
      const { adminKey, username: rawUser, name: rawName, password } = req.body ?? {};
      const existing = await pool.query('SELECT 1 FROM staff_users LIMIT 1');
      if (existing.rows[0]) throw new HttpError(409, 'Setup is already done. Sign in instead.');
      if (!checkAdminKey({ headers: { 'x-admin-key': adminKey } })) throw new HttpError(401, 'The setup key is not correct.');
      const username = cleanUsername(rawUser);
      const name = cleanName(rawName);
      if (!validUsername(username)) throw new HttpError(400, 'Username: 3–40 characters, letters, numbers, dot, dash or underscore.');
      if (!name || name.length > 100) throw new HttpError(400, 'Enter your name.');
      checkPassword(password);
      const hash = await hashSecret(password);
      // Only when no account exists (the WHERE makes this safe against two setups at once)
      const { rows } = await pool.query(
        `INSERT INTO staff_users (username, name, role, password_hash)
              SELECT $1, $2, 'admin', $3 WHERE NOT EXISTS (SELECT 1 FROM staff_users)
         RETURNING *`,
        [username, name, hash]
      );
      if (!rows[0]) throw new HttpError(409, 'Setup is already done. Sign in instead.');
      await startSession(req, res, rows[0]);
      res.status(201).json({ user: publicUser(rows[0]) });
    }));

    // Emergency: reset an admin's password with the ADMIN_KEY (e.g. the only admin forgot it)
    app.post('/api/staff/recover', keyLimiter, wrap(async (req, res) => {
      if (req.get('x-staff') !== '1') throw new HttpError(403, 'Forbidden');
      const { adminKey, username: rawUser, password } = req.body ?? {};
      if (!checkAdminKey({ headers: { 'x-admin-key': adminKey } })) throw new HttpError(401, 'The recovery key is not correct.');
      checkPassword(password);
      const { rows } = await pool.query(
        `UPDATE staff_users SET password_hash = $2, active = TRUE, failed_logins = 0, locked_until = NULL, updated_at = NOW()
          WHERE username = $1 AND role = 'admin' RETURNING id`,
        [cleanUsername(rawUser), await hashSecret(password)]
      );
      if (!rows[0]) throw new HttpError(404, 'No admin account with that username.');
      await pool.query('DELETE FROM staff_sessions WHERE staff_id = $1', [rows[0].id]);
      res.json({ success: true });
    }));

    app.post('/api/staff/login', loginLimiter, wrap(async (req, res) => {
      if (req.get('x-staff') !== '1') throw new HttpError(403, 'Forbidden');
      const username = cleanUsername(req.body?.username);
      const password = typeof req.body?.password === 'string' ? req.body.password : '';
      const invalid = new HttpError(401, 'Username or password is not correct.');
      const { rows } = await pool.query('SELECT * FROM staff_users WHERE username = $1', [username]);
      const user = rows[0];
      if (user?.locked_until && new Date(user.locked_until) > new Date()) {
        throw new HttpError(429, `Too many wrong passwords. Try again in ${LOCK_MINUTES} minutes.`);
      }
      const ok = await checkSecret(password, user?.password_hash);
      if (!user || !ok) {
        if (user) {
          await pool.query(
            `UPDATE staff_users
                SET failed_logins = CASE WHEN failed_logins + 1 >= $2 THEN 0 ELSE failed_logins + 1 END,
                    locked_until = CASE WHEN failed_logins + 1 >= $2 THEN NOW() + make_interval(mins => $3) ELSE locked_until END
              WHERE id = $1`,
            [user.id, MAX_FAILED, LOCK_MINUTES]
          );
        }
        throw invalid;
      }
      if (!user.active) throw new HttpError(403, 'This account is disabled. Ask an admin.');
      await startSession(req, res, user);
      res.json({ user: publicUser(user) });
    }));

    app.post('/api/staff/logout', (req, res) => {
      const token = readCookie(req, COOKIE);
      if (token) pool.query('DELETE FROM staff_sessions WHERE token_hash = $1', [sha256(token)]).catch(() => {});
      res.setHeader('Set-Cookie', makeCookie(req, { name: COOKIE, value: '', path: '/api', maxAge: 0, sameSite: 'Strict' }));
      res.json({ success: true });
    });

    app.get('/api/staff/me', anyStaff, wrap(async (req, res) => {
      const { rows } = await pool.query('SELECT * FROM staff_users WHERE id = $1', [req.staff.id]);
      const access = await accessList(pool, req.staff.id);
      // limited: the trainer only sees the courses in `access`
      res.json({ user: { ...req.staff, ...publicUser(rows[0]), access, limited: req.staff.role !== 'admin' && access.length > 0 } });
    }));

    // Own profile: name, phone, email (role and username stay with the admin)
    app.patch('/api/staff/me', anyStaff, wrap(async (req, res) => {
      const name = cleanName(req.body?.name);
      if (!name || name.length > 100) throw new HttpError(400, 'Enter your name.');
      const phone = String(req.body?.phone ?? '').replace(/[^\d+]/g, '').slice(0, 20) || null;
      const rawEmail = String(req.body?.email ?? '').trim();
      const email = rawEmail ? cleanEmail(rawEmail) : null;
      if (rawEmail && !email) throw new HttpError(400, 'Enter a valid email address, or leave it empty.');
      const { rows } = await pool.query('UPDATE staff_users SET name = $2, phone = $3, email = $4, updated_at = NOW() WHERE id = $1 RETURNING *', [req.staff.id, name, phone, email]);
      res.json({ user: publicUser(rows[0]) });
    }));

    // Profile picture (JPG / PNG / WebP up to 2 MB, checked by its first bytes)
    app.post('/api/staff/me/photo', anyStaff, express.raw({ type: () => true, limit: 2 * 1024 * 1024 }), wrap(async (req, res) => {
      const buf = req.body;
      if (!Buffer.isBuffer(buf) || buf.length < 100) throw new HttpError(400, 'Choose an image.');
      let ext = null;
      if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) ext = 'jpg';
      else if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) ext = 'png';
      else if (buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') ext = 'webp';
      if (!ext) throw new HttpError(400, 'Use a JPG, PNG or WebP image.');
      const name = `${crypto.randomUUID()}.${ext}`;
      await mkdir(STAFF_PHOTO_DIR, { recursive: true });
      await writeFile(path.join(STAFF_PHOTO_DIR, name), buf);
      const old = (await pool.query('SELECT photo_file FROM staff_users WHERE id = $1', [req.staff.id])).rows[0]?.photo_file;
      const { rows } = await pool.query('UPDATE staff_users SET photo_file = $2, updated_at = NOW() WHERE id = $1 RETURNING *', [req.staff.id, name]);
      if (old) await rm(path.join(STAFF_PHOTO_DIR, old), { force: true });
      res.status(201).json({ user: publicUser(rows[0]) });
    }));

    app.delete('/api/staff/me/photo', anyStaff, wrap(async (req, res) => {
      const old = (await pool.query('SELECT photo_file FROM staff_users WHERE id = $1', [req.staff.id])).rows[0]?.photo_file;
      const { rows } = await pool.query('UPDATE staff_users SET photo_file = NULL, updated_at = NOW() WHERE id = $1 RETURNING *', [req.staff.id]);
      if (old) await rm(path.join(STAFF_PHOTO_DIR, old), { force: true });
      res.json({ user: publicUser(rows[0]) });
    }));

    // Any signed-in staff member can see colleagues' pictures (staff list, routine)
    app.get('/api/staff/photo/:id', anyStaff, wrap(async (req, res) => {
      const file = (await pool.query('SELECT photo_file FROM staff_users WHERE id = $1', [Number(req.params.id)])).rows[0]?.photo_file;
      if (!file || !/^[\w-]+\.(jpg|png|webp)$/.test(file)) return res.status(404).end();
      res.setHeader('Cache-Control', 'private, max-age=86400');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.type(path.extname(file).slice(1));
      res.sendFile(path.join(STAFF_PHOTO_DIR, file), (err) => {
        if (err && !res.headersSent) res.status(404).end();
      });
    }));

    app.post('/api/staff/me/password', anyStaff, wrap(async (req, res) => {
      const { currentPassword, newPassword } = req.body ?? {};
      checkPassword(newPassword);
      const { rows } = await pool.query('SELECT password_hash FROM staff_users WHERE id = $1', [req.staff.id]);
      if (!(await checkSecret(currentPassword ?? '', rows[0]?.password_hash))) throw new HttpError(400, 'Current password is not correct.');
      await pool.query('UPDATE staff_users SET password_hash = $2, updated_at = NOW() WHERE id = $1', [req.staff.id, await hashSecret(newPassword)]);
      // Sign out other devices
      await pool.query('DELETE FROM staff_sessions WHERE staff_id = $1 AND token_hash <> $2', [req.staff.id, req.staffSession]);
      res.json({ success: true });
    }));

    // ----- staff accounts (admin only) -----

    app.get('/api/staff/users', adminOnly, wrap(async (req, res) => {
      const { rows } = await pool.query('SELECT * FROM staff_users ORDER BY role, name');
      const users = [];
      for (const u of rows) users.push({ ...publicUser(u), access: await accessList(pool, u.id) });
      res.json({ users });
    }));

    // ----- course assignments (admin only) -----

    // Assign a course (all batches, or one batch) to a trainer
    app.post('/api/staff/users/:id/access', adminOnly, wrap(async (req, res) => {
      const id = Number(req.params.id);
      const u = (await pool.query('SELECT role FROM staff_users WHERE id = $1', [id])).rows[0];
      if (!u) throw new HttpError(404, 'Account not found.');
      if (u.role !== 'trainer') throw new HttpError(400, 'Only trainers get course assignments — admins always see every course.');
      const courseId = Number(req.body?.courseId);
      const course = (await pool.query('SELECT id FROM lms_courses WHERE id = $1', [courseId])).rows[0];
      if (!course) throw new HttpError(400, 'Choose a course.');
      const batch = req.body?.batch ? String(req.body.batch).trim() : null;
      if (batch) {
        const b = (await pool.query('SELECT 1 FROM fc_batches WHERE code = $1 AND course_id = $2', [batch, courseId])).rows[0];
        if (!b) throw new HttpError(400, `“${batch}” is not a batch of this course.`);
      }
      if (!batch) {
        // "All batches" replaces single-batch rows for this course
        await pool.query('DELETE FROM staff_course_access WHERE staff_id = $1 AND course_id = $2 AND batch_code IS NOT NULL', [id, courseId]);
      } else if ((await pool.query('SELECT 1 FROM staff_course_access WHERE staff_id = $1 AND course_id = $2 AND batch_code IS NULL', [id, courseId])).rows[0]) {
        throw new HttpError(409, 'This trainer already has all batches of this course.');
      }
      await pool.query(
        `INSERT INTO staff_course_access (staff_id, course_id, batch_code, created_by) VALUES ($1, $2, $3, $4)
         ON CONFLICT (staff_id, course_id, COALESCE(batch_code, '')) DO NOTHING`,
        [id, courseId, batch, req.staff.name]
      );
      res.status(201).json({ access: await accessList(pool, id) });
    }));

    app.delete('/api/staff/access/:accessId', adminOnly, wrap(async (req, res) => {
      const { rows } = await pool.query('DELETE FROM staff_course_access WHERE id = $1 RETURNING staff_id', [Number(req.params.accessId)]);
      if (!rows[0]) throw new HttpError(404, 'Assignment not found.');
      res.json({ access: await accessList(pool, rows[0].staff_id) });
    }));

    app.post('/api/staff/users', adminOnly, wrap(async (req, res) => {
      const username = cleanUsername(req.body?.username);
      const name = cleanName(req.body?.name);
      const role = req.body?.role;
      if (!validUsername(username)) throw new HttpError(400, 'Username: 3–40 characters, letters, numbers, dot, dash or underscore.');
      if (!name || name.length > 100) throw new HttpError(400, 'Enter a name.');
      if (!ROLES.includes(role)) throw new HttpError(400, 'Role must be admin, trainer or accounts.');
      checkPassword(req.body?.password);
      const { rows } = await pool.query(
        `INSERT INTO staff_users (username, name, role, password_hash) VALUES ($1, $2, $3, $4)
         ON CONFLICT (username) DO NOTHING RETURNING *`,
        [username, name, role, await hashSecret(req.body.password)]
      );
      if (!rows[0]) throw new HttpError(409, 'That username is already taken.');
      res.status(201).json({ user: publicUser(rows[0]) });
    }));

    app.patch('/api/staff/users/:id', adminOnly, wrap(async (req, res) => {
      const id = Number(req.params.id);
      const { name: rawName, role, active, password } = req.body ?? {};
      const { rows } = await pool.query('SELECT * FROM staff_users WHERE id = $1', [id]);
      const user = rows[0];
      if (!user) throw new HttpError(404, 'Account not found.');
      if (id === req.staff.id && (active === false || (role && role !== 'admin'))) {
        throw new HttpError(400, 'You cannot disable or demote your own account.');
      }
      if (role !== undefined && !ROLES.includes(role)) throw new HttpError(400, 'Role must be admin, trainer or accounts.');
      const { phone: rawPhone, email: rawEmail } = req.body ?? {};
      const phone = rawPhone === undefined ? user.phone : String(rawPhone ?? '').replace(/[^\d+]/g, '').slice(0, 20) || null;
      const email = rawEmail === undefined ? user.email : String(rawEmail ?? '').trim() ? cleanEmail(rawEmail) : null;
      if (rawEmail && String(rawEmail).trim() && !email) throw new HttpError(400, 'Enter a valid email address, or leave it empty.');
      const name = rawName === undefined ? user.name : cleanName(rawName);
      if (!name) throw new HttpError(400, 'Enter a name.');
      let hash = user.password_hash;
      if (password !== undefined) {
        checkPassword(password);
        hash = await hashSecret(password);
      }
      const updated = await pool.query(
        `UPDATE staff_users SET name = $2, role = $3, active = $4, password_hash = $5,
                failed_logins = CASE WHEN $6 THEN 0 ELSE failed_logins END,
                locked_until = CASE WHEN $6 THEN NULL ELSE locked_until END, phone = $7, email = $8, updated_at = NOW()
          WHERE id = $1 RETURNING *`,
        [id, name, role ?? user.role, active === undefined ? user.active : active === true, hash, password !== undefined, phone, email]
      );
      // Keep at least one active admin
      const admins = await pool.query(`SELECT COUNT(*)::int AS n FROM staff_users WHERE role = 'admin' AND active`);
      if (admins.rows[0].n === 0) {
        await pool.query('UPDATE staff_users SET role = $2, active = $3 WHERE id = $1', [id, user.role, user.active]);
        throw new HttpError(400, 'There must be at least one active admin.');
      }
      if (password !== undefined || active === false) await pool.query('DELETE FROM staff_sessions WHERE staff_id = $1', [id]);
      res.json({ user: { ...publicUser(updated.rows[0]), access: await accessList(pool, id) } });
    }));

    // ----- dashboard numbers -----

    app.get('/api/staff/dashboard', anyStaff, wrap(async (req, res) => {
      const current = await currentBatch(pool);
      const batch = current.code;
      const [reg, money, lms, recentRegs, recentQuiz] = await Promise.all([
        pool.query(
          `SELECT COUNT(*)::int AS total,
                  COUNT(*) FILTER (WHERE admission_paid)::int AS admitted,
                  COUNT(*) FILTER (WHERE certificate_paid)::int AS certificate_paid,
                  COUNT(*) FILTER (WHERE created_at > NOW() - INTERVAL '24 hours')::int AS last24h
             FROM fc_registrations WHERE batch = $1`,
          [batch]
        ),
        pool.query(
          `SELECT COALESCE(SUM(p.amount), 0)::float AS collected,
                  COALESCE(SUM(p.amount) FILTER (WHERE p.channel = 'online'), 0)::float AS online,
                  COALESCE(SUM(p.amount) FILTER (WHERE p.channel = 'cash'), 0)::float AS cash
             FROM fc_payments p JOIN fc_registrations r ON r.id = p.registration_id
            WHERE p.status = 'paid' AND r.batch = $1`,
          [batch]
        ),
        pool.query(
          `SELECT (SELECT COUNT(*) FROM lms_enrollments WHERE batch = $1 AND status <> 'withdrawn')::int AS enrolled,
                  (SELECT COUNT(DISTINCT st.id) FROM lms_students st JOIN lms_enrollments e ON e.student_id = st.id
                     JOIN lms_sessions s ON s.student_id = st.id
                    WHERE e.batch = $1 AND s.last_seen_at > NOW() - INTERVAL '24 hours')::int AS active24h,
                  (SELECT COUNT(*) FROM lms_attempts a JOIN lms_enrollments e ON e.id = a.enrollment_id
                    WHERE e.batch = $1 AND a.submitted_at IS NOT NULL)::int AS quizzes,
                  (SELECT ROUND(AVG(a.score * 100.0 / NULLIF(a.max_score, 0)))::int FROM lms_attempts a JOIN lms_enrollments e ON e.id = a.enrollment_id
                    WHERE e.batch = $1 AND a.submitted_at IS NOT NULL) AS avg_pct,
                  (SELECT COUNT(*) FROM fc_certificates c JOIN fc_registrations r ON r.id = c.registration_id
                    WHERE r.batch = $1 AND NOT c.revoked)::int AS certificates`,
          [batch]
        ),
        pool.query(
          `SELECT id, name, phone, admission_paid, created_at FROM fc_registrations WHERE batch = $1 ORDER BY created_at DESC LIMIT 6`,
          [batch]
        ),
        pool.query(
          `SELECT a.id, a.score, a.max_score, a.submitted_at, m.day_no, m.quiz_kind, st.name
             FROM lms_attempts a JOIN lms_enrollments e ON e.id = a.enrollment_id
             JOIN lms_students st ON st.id = e.student_id JOIN lms_modules m ON m.id = a.module_id
            WHERE e.batch = $1 AND a.submitted_at IS NOT NULL
            ORDER BY a.submitted_at DESC LIMIT 8`,
          [batch]
        ),
      ]);
      // "My courses" for a course-limited trainer, and today's classes for everyone (within their courses)
      const scope = await staffScope(pool, req);
      let myCourses = null;
      if (scope !== null) {
        const { rows } = await pool.query(
          `SELECT c.id, c.title, c.title_bn, c.slug, b.code AS batch, b.is_current, to_char(b.start_date, 'YYYY-MM-DD') AS start_date,
                  (SELECT COUNT(*)::int FROM lms_enrollments e WHERE e.course_id = c.id AND e.batch = b.code AND e.status <> 'withdrawn') AS students
             FROM lms_courses c JOIN fc_batches b ON b.course_id = c.id
            WHERE c.id = ANY($1) ORDER BY c.title, b.is_current DESC, b.start_date DESC NULLS LAST`,
          [[...scope.keys()]]
        );
        myCourses = rows.filter((r) => allowsBatch(scope, r.id, r.batch)).map((r) => ({ courseId: r.id, title: r.title, titleBn: r.title_bn, slug: r.slug, batch: r.batch, isCurrent: r.is_current, startDate: r.start_date, students: r.students }));
      }
      const today = await pool.query(
        `SELECT s.id, s.course_id, s.batch_code, s.title, s.starts_at, s.ends_at, s.mode, s.room, s.meeting_url, s.cancelled,
                c.title AS course_title, m.day_no, u.name AS trainer_name
           FROM class_sessions s JOIN lms_courses c ON c.id = s.course_id
           LEFT JOIN lms_modules m ON m.id = s.module_id LEFT JOIN staff_users u ON u.id = s.trainer_id
          WHERE (s.starts_at AT TIME ZONE 'Asia/Dhaka')::date = (NOW() AT TIME ZONE 'Asia/Dhaka')::date
          ORDER BY s.starts_at`
      ).catch(() => ({ rows: [] }));
      const todayClasses = today.rows
        .filter((r) => allowsBatch(scope, r.course_id, r.batch_code))
        .map((r) => ({ id: r.id, courseTitle: r.course_title, batch: r.batch_code, title: r.title, day: r.day_no, startsAt: r.starts_at, endsAt: r.ends_at, mode: r.mode, room: r.room, meetingUrl: r.meeting_url, cancelled: r.cancelled, trainer: r.trainer_name }));
      const unanswered = req.staff.role === 'accounts' ? 0 : await unansweredCount(pool, scope).catch(() => 0);
      res.json({
        myCourses,
        todayClasses,
        unansweredQuestions: unanswered,
        batch,
        seatsTotal: current.seats,
        batchInfo: current,
        registrations: reg.rows[0],
        money: req.staff.role === 'admin' || req.staff.role === 'accounts' ? money.rows[0] : null,
        lms: lms.rows[0],
        recentRegistrations: req.staff.role === 'admin' || req.staff.role === 'accounts' ? recentRegs.rows : [],
        recentQuizzes: recentQuiz.rows,
      });
    }));
  }

  return { requireStaff, registerRoutes };
}
