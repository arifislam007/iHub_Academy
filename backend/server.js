// Load .env before any module below reads process.env
import 'dotenv/config';
import crypto from 'node:crypto';
import express from 'express';
import cors from 'cors';
import pg from 'pg';
import rateLimit from 'express-rate-limit';
import { registerFreeCourseRoutes, FC_SCHEMA_SQL } from './freeCourse.js';
import { registerLmsRoutes, LMS_SCHEMA_SQL, seedLmsContent } from './lms.js';
import { createStaffAuth, STAFF_SCHEMA_SQL } from './staff.js';
import { registerBatchRoutes, BATCH_SCHEMA_SQL, seedBatches, linkBatchesToCourses } from './batches.js';
import { registerCourseRoutes, COURSE_CONTENT_PATH } from './courses.js';
import { registerShopRoutes, SHOP_SCHEMA_SQL } from './shop.js';
import { registerCampaignRoutes, seedFreeCampaign, CAMPAIGN_CONTENT_PATH } from './campaigns.js';
import { registerRegistrationRoutes } from './registrations.js';
import { MAILER_SCHEMA, registerEmailRoutes } from './mailer.js';
import { registerStudentAccountRoutes } from './students.js';
import { ACCESS_SCHEMA } from './access.js';
import { ROUTINE_SCHEMA, registerRoutineRoutes } from './routine.js';
import { ATTENDANCE_SCHEMA, registerAttendanceRoutes } from './attendance.js';
import { NOTICES_SCHEMA, registerNoticeRoutes } from './notices.js';
import { registerPaymentRoutes } from './payments.js';
import { ASSIGNMENTS_SCHEMA, registerAssignmentRoutes } from './assignments.js';
import { DISCUSSION_SCHEMA, registerDiscussionRoutes } from './discussion.js';
import { registerAdminRoutes } from './admin.js';
import { registerReceiptRoutes } from './receipts.js';
import { isShurjoPayConfigured, SP_ENDPOINT, SP_PREFIX } from './shurjopay.js';

const { Pool } = pg;
// DATE columns (batch start/end, certificate dates) as plain 'YYYY-MM-DD' strings, so no timezone can shift them
pg.types.setTypeParser(1082, (value) => value);
const app = express();
const port = process.env.PORT || 3000;

// Input limits (keep in sync with maxLength in src/app/components/Contact.tsx)
const LIMITS = { name: 100, email: 254, message: 2500 };
const MIN_ADMIN_KEY_LENGTH = 32;

// Database connection pool
// Determine whether to use SSL for Postgres. Allow override with DB_SSL env var.
const useSsl = (process.env.DB_SSL === 'true') || (
  process.env.NODE_ENV === 'production' && process.env.DATABASE_URL && process.env.DATABASE_URL.includes('sslmode=require')
);

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  // Verify the server certificate unless explicitly allowed (e.g. a self-signed dev DB).
  ssl: useSsl ? { rejectUnauthorized: process.env.DB_SSL_ALLOW_SELF_SIGNED !== 'true' } : false,
});

async function waitForDatabase(retries = 20, delayMs = 1500) {
  let lastError;

  for (let attempt = 1; attempt <= retries; attempt += 1) {
    try {
      const client = await pool.connect();
      client.release();
      return;
    } catch (error) {
      lastError = error;
      console.log(`Waiting for database (${attempt}/${retries})...`);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }

  throw lastError;
}

// Requests arrive via the app's nginx container, which sets X-Forwarded-For to the
// real client IP (resolved from the outer TLS proxy). Trust exactly that one hop.
app.set('trust proxy', Number(process.env.TRUST_PROXY_HOPS ?? 1));
app.disable('x-powered-by');

// Middleware
// The site and API share an origin behind nginx, so CORS is only needed for local
// development (e.g. ALLOWED_ORIGINS=http://localhost:5173). Unset = no cross-origin access.
const allowedOrigins = (process.env.ALLOWED_ORIGINS || '')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);
if (allowedOrigins.length) {
  app.use(cors({ origin: allowedOrigins }));
}
// Small JSON bodies everywhere, except a day's guided lab/practice text, which parses its own (larger) body
const smallJson = express.json({ limit: '10kb' });
app.use((req, res, next) => (COURSE_CONTENT_PATH.test(req.path) || CAMPAIGN_CONTENT_PATH.test(req.path) ? next() : smallJson(req, res, next)));
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Cache-Control', 'no-store');
  next();
});

// Public form: 5 submissions per IP per 15 minutes
const submitLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 5,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many submissions. Please try again later or call 01835350647.' },
});

// Admin routes (staff are signed in with a session, so this only guards against runaway scripts)
const adminLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 300,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { error: 'Too many requests. Please try again later.' },
});

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// Admin auth: header `x-admin-key` must match ADMIN_KEY (timing-safe).
// The key is never accepted from the query string, since URLs end up in logs.
function checkAdminKey(req) {
  const adminKey = process.env.ADMIN_KEY || '';
  if (adminKey.length < MIN_ADMIN_KEY_LENGTH) return false;

  const provided = req.headers['x-admin-key'];
  if (typeof provided !== 'string') return false;

  const expected = crypto.createHash('sha256').update(adminKey).digest();
  const actual = crypto.createHash('sha256').update(provided).digest();
  return crypto.timingSafeEqual(expected, actual);
}

// Staff portal accounts (username + password). The ADMIN_KEY above is only used to create
// the first admin account and for emergency password resets (see staff.js).
const staffAuth = createStaffAuth({ pool, checkAdminKey });
const requireAdmin = staffAuth.requireStaff(['admin']);
const requireTrainer = staffAuth.requireStaff(['admin', 'trainer']);
// Payments only: registrations, dues, recording cash, money reports
const requirePayments = staffAuth.requireStaff(['admin', 'accounts']);

// Get recent contacts (admin-only)
app.get('/api/contacts', adminLimiter, requireAdmin, async (req, res) => {
  try {
    const result = await pool.query(
      'SELECT id, name, email, message, created_at FROM contacts ORDER BY created_at DESC LIMIT 100'
    );
    res.json(result.rows);
  } catch (error) {
    console.error('Error fetching contacts:', error);
    res.status(500).json({ error: 'Failed to fetch contacts' });
  }
});

// Neutralise values that spreadsheet apps would evaluate as formulas (CSV injection)
function escapeCsv(val) {
  if (val === null || val === undefined) return '';
  let s = val instanceof Date ? val.toISOString() : String(val);
  if (/^[=+\-@\t\r]/.test(s)) {
    s = `'${s}`;
  }
  if (/[",\n\r]/.test(s)) {
    return '"' + s.replace(/"/g, '""') + '"';
  }
  return s;
}

// CSV export (admin-only)
app.get('/api/contacts/export', adminLimiter, requireAdmin, async (req, res) => {
  try {
    const result = await pool.query(
      'SELECT id, name, email, message, created_at FROM contacts ORDER BY created_at DESC'
    );

    const rows = result.rows;
    const headers = ['id', 'name', 'email', 'message', 'created_at'];

    const csvLines = [headers.join(',')];
    for (const r of rows) {
      csvLines.push(headers.map((h) => escapeCsv(r[h])).join(','));
    }

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="contacts_export.csv"');
    res.send(csvLines.join('\n'));
  } catch (error) {
    console.error('Error exporting contacts:', error);
    res.status(500).json({ error: 'Failed to export contacts' });
  }
});

// Create new contact (public)
app.post('/api/contacts', submitLimiter, async (req, res) => {
  const { name, email, message, website } = req.body ?? {};

  // Honeypot: real users never see or fill the hidden `website` field.
  // Pretend success so bots don't learn they were filtered.
  if (website) {
    return res.status(201).json({ success: true, message: 'Contact submitted successfully' });
  }

  // Validation
  if (typeof name !== 'string' || typeof email !== 'string' || typeof message !== 'string') {
    return res.status(400).json({ error: 'Name, email, and message are required' });
  }

  const cleanName = name.trim();
  const cleanEmail = email.trim();
  const cleanMessage = message.trim();

  if (!cleanName || !cleanEmail || !cleanMessage) {
    return res.status(400).json({ error: 'Name, email, and message are required' });
  }

  if (cleanName.length > LIMITS.name || cleanEmail.length > LIMITS.email || cleanMessage.length > LIMITS.message) {
    return res.status(400).json({ error: 'One or more fields are too long' });
  }

  // Basic email validation
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailRegex.test(cleanEmail)) {
    return res.status(400).json({ error: 'Invalid email format' });
  }

  try {
    const result = await pool.query(
      'INSERT INTO contacts (name, email, message) VALUES ($1, $2, $3) RETURNING id, created_at',
      [cleanName, cleanEmail, cleanMessage]
    );

    res.status(201).json({
      success: true,
      message: 'Contact submitted successfully',
      contactId: result.rows[0].id,
      createdAt: result.rows[0].created_at,
    });
  } catch (error) {
    console.error('Error saving contact:', error);
    res.status(500).json({ error: 'Failed to save contact' });
  }
});

// Free Computer Course campaign (registration, shurjoPay, certificates)
registerFreeCourseRoutes(app, { pool, requireAdmin, requirePayments, adminLimiter, escapeCsv });

// Student LMS (login, daily quizzes, results) and its staff tools
const lmsAuth = registerLmsRoutes(app, { pool, requireStaff: requireTrainer });

// Buying courses (website + student portal), shurjoPay, automatic enrollment
registerShopRoutes(app, { pool, ...lmsAuth, requireAdmin, requireTrainer, requirePayments });

// Student sign-up, "Forgot PIN", profile picture and email
registerStudentAccountRoutes(app, { pool, ...lmsAuth });

// Class routine (staff timetable, student "my classes", online class links)
registerRoutineRoutes(app, { pool, requireTrainer, requireStudent: lmsAuth.requireStudent });

// Attendance, notice board, payment history and dues
registerAttendanceRoutes(app, { pool, requireTrainer, requireStudent: lmsAuth.requireStudent });
registerNoticeRoutes(app, { pool, requireTrainer, ...lmsAuth });
registerPaymentRoutes(app, { pool, requireAdmin: requirePayments, requireStudent: lmsAuth.requireStudent });

// Assignments, discussion, admin tools (students, reports, site details)
registerAssignmentRoutes(app, { pool, requireTrainer, ...lmsAuth });
registerDiscussionRoutes(app, { pool, requireTrainer, ...lmsAuth });
registerAdminRoutes(app, { pool, requireAdmin, requirePayments });

// Money receipts (students: their own; admin/accounts: view and email)
registerReceiptRoutes(app, { pool, requirePayments, requireStudent: lmsAuth.requireStudent });

// Campaign landing pages and coupons (admins)
registerCampaignRoutes(app, { pool, requireAdmin });

// All sign-ups from every course and batch (staff Registrations page)
registerRegistrationRoutes(app, { pool, requireAdmin: requirePayments });

// Outgoing email (SMTP) settings, test and log — admins only
registerEmailRoutes(app, { pool, requireAdmin, limiter: rateLimit({ windowMs: 15 * 60 * 1000, limit: 200, standardHeaders: 'draft-7', legacyHeaders: false }) });

// Staff-made courses: days, guided lab/practice text, question bank, students
registerCourseRoutes(app, { pool, requireAdmin, requireTrainer });

// Staff portal: login, accounts, dashboard
staffAuth.registerRoutes(app);

// Batches (start/end date, seats, current batch) — admins only
registerBatchRoutes(app, { pool, requireAdmin });

// Unknown API routes
app.use('/api', (req, res) => {
  res.status(404).json({ error: 'Not found' });
});

// Error handling middleware (e.g. malformed or oversized JSON bodies)
app.use((err, req, res, next) => {
  if (err.type === 'entity.too.large') {
    return res.status(413).json({ error: 'Request too large' });
  }
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Invalid request body' });
  }
  console.error('Unhandled error:', err);
  res.status(500).json({ error: 'Internal server error' });
});

// Start server
(async () => {
  try {
    if ((process.env.ADMIN_KEY || '').length < MIN_ADMIN_KEY_LENGTH) {
      console.warn(`ADMIN_KEY is missing or shorter than ${MIN_ADMIN_KEY_LENGTH} characters: first-admin setup and password recovery are disabled.`);
    }

    await waitForDatabase();
    // Create campaign tables on existing databases too (init.sql only runs on a fresh volume)
    await pool.query(MAILER_SCHEMA);
    await pool.query(FC_SCHEMA_SQL);
    await pool.query(LMS_SCHEMA_SQL);
    await pool.query(STAFF_SCHEMA_SQL);
    await pool.query(BATCH_SCHEMA_SQL);
    await pool.query(SHOP_SCHEMA_SQL);
    await pool.query(ACCESS_SCHEMA); // trainer course assignments, staff profile
    await pool.query(ROUTINE_SCHEMA); // class routine
    await pool.query(ATTENDANCE_SCHEMA); // attendance marks
    await pool.query(NOTICES_SCHEMA); // notice board
    await pool.query(ASSIGNMENTS_SCHEMA); // assignments + submissions
    await pool.query(DISCUSSION_SCHEMA); // discussion threads + posts
    await pool.query('ALTER TABLE lms_modules ADD COLUMN IF NOT EXISTS topics VARCHAR(300)'); // topic tags per day
    await seedBatches(pool);
    const courses = await seedLmsContent(pool);
    await linkBatchesToCourses(pool); // every batch belongs to one course
    await seedFreeCampaign(pool); // draft campaign copy of the free course page
    console.log('LMS courses loaded:', courses.map((c) => `${c.slug} (${c.questions} questions)`).join(', '));
    if (!isShurjoPayConfigured()) {
      console.warn('SP_USERNAME / SP_PASSWORD (or SHURJOPAY_USERNAME / SHURJOPAY_PASSWORD) not set: online payment for the free course is disabled.');
    } else {
      console.log(`shurjoPay enabled: ${SP_ENDPOINT} (prefix ${SP_PREFIX})`);
    }
    if (process.env.NODE_ENV === 'production' && !process.env.PUBLIC_SITE_URL) {
      console.warn('PUBLIC_SITE_URL is not set: shurjoPay return URLs will point to localhost.');
    }

    app.listen(port, () => {
      console.log(`Skill Academy API running on port ${port}`);
      console.log(`Environment: ${process.env.NODE_ENV || 'development'}`);
    });
  } catch (error) {
    console.error('Database connection failed during startup:', error);
    process.exit(1);
  }
})();

// Graceful shutdown
process.on('SIGTERM', () => {
  console.log('SIGTERM signal received: closing HTTP server');
  pool.end(() => {
    console.log('Database connection pool closed');
    process.exit(0);
  });
});
