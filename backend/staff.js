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

const COOKIE = 'staff_sid';
const SESSION_HOURS = 12;
const MAX_FAILED = 5;
const LOCK_MINUTES = 15;
export const ROLES = ['admin', 'trainer'];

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
  lastLoginAt: u.last_login_at, createdAt: u.created_at,
});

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

    app.get('/api/staff/me', anyStaff, (req, res) => res.json({ user: req.staff }));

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
      res.json({ users: rows.map(publicUser) });
    }));

    app.post('/api/staff/users', adminOnly, wrap(async (req, res) => {
      const username = cleanUsername(req.body?.username);
      const name = cleanName(req.body?.name);
      const role = req.body?.role;
      if (!validUsername(username)) throw new HttpError(400, 'Username: 3–40 characters, letters, numbers, dot, dash or underscore.');
      if (!name || name.length > 100) throw new HttpError(400, 'Enter a name.');
      if (!ROLES.includes(role)) throw new HttpError(400, 'Role must be admin or trainer.');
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
      if (role !== undefined && !ROLES.includes(role)) throw new HttpError(400, 'Role must be admin or trainer.');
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
                locked_until = CASE WHEN $6 THEN NULL ELSE locked_until END, updated_at = NOW()
          WHERE id = $1 RETURNING *`,
        [id, name, role ?? user.role, active === undefined ? user.active : active === true, hash, password !== undefined]
      );
      // Keep at least one active admin
      const admins = await pool.query(`SELECT COUNT(*)::int AS n FROM staff_users WHERE role = 'admin' AND active`);
      if (admins.rows[0].n === 0) {
        await pool.query('UPDATE staff_users SET role = $2, active = $3 WHERE id = $1', [id, user.role, user.active]);
        throw new HttpError(400, 'There must be at least one active admin.');
      }
      if (password !== undefined || active === false) await pool.query('DELETE FROM staff_sessions WHERE staff_id = $1', [id]);
      res.json({ user: publicUser(updated.rows[0]) });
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
      res.json({
        batch,
        seatsTotal: current.seats,
        batchInfo: current,
        registrations: reg.rows[0],
        money: req.staff.role === 'admin' ? money.rows[0] : null,
        lms: lms.rows[0],
        recentRegistrations: req.staff.role === 'admin' ? recentRegs.rows : [],
        recentQuizzes: recentQuiz.rows,
      });
    }));
  }

  return { requireStaff, registerRoutes };
}
