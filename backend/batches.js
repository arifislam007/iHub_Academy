// Free course batches: start/end date, seats, batch number, class time, admission switch.
// One batch is "current": new registrations go there and the landing page shows it.
//
// Registrations keep pointing at a batch by its code (fc_registrations.batch, e.g. "2026-12-17"),
// so the code never changes after creation, even if the start date is edited later.
// On first start the table is filled from FC_BATCH / FC_SEATS / FC_BATCH_NO in .env.
import rateLimit from 'express-rate-limit';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export const BATCH_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS fc_batches (
    id SERIAL PRIMARY KEY,
    code VARCHAR(20) NOT NULL UNIQUE,
    batch_no VARCHAR(10) NOT NULL,
    start_date DATE,
    end_date DATE,
    seats INT NOT NULL DEFAULT 24,
    class_time VARCHAR(80),
    orientation_time VARCHAR(40),
    admission_open BOOLEAN NOT NULL DEFAULT TRUE,
    is_current BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
-- At most one current batch
CREATE UNIQUE INDEX IF NOT EXISTS fc_batches_one_current ON fc_batches (is_current) WHERE is_current;
`;

const DEFAULTS = {
  code: process.env.FC_BATCH || '2026-12-17',
  batchNo: process.env.FC_BATCH_NO || '01',
  seats: Number(process.env.FC_SEATS) || 24,
  classTime: 'সকাল ১০টা – দুপুর ১২টা',
  orientationTime: 'সকাল ১০টায়',
};

const iso = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : d ? String(d).slice(0, 10) : null);

export function toBatch(row) {
  return {
    id: row.id,
    code: row.code,
    batchNo: row.batch_no,
    startDate: iso(row.start_date),
    endDate: iso(row.end_date),
    seats: row.seats,
    classTime: row.class_time || DEFAULTS.classTime,
    orientationTime: row.orientation_time || DEFAULTS.orientationTime,
    admissionOpen: row.admission_open,
    isCurrent: row.is_current,
  };
}

/** Fill the table on first start (from .env) and add any batch codes that registrations already use. Never deletes. */
export async function seedBatches(pool) {
  const { rows } = await pool.query('SELECT COUNT(*)::int AS n FROM fc_batches');
  if (rows[0].n === 0) {
    await pool.query(
      `INSERT INTO fc_batches (code, batch_no, start_date, seats, class_time, orientation_time, admission_open, is_current)
            VALUES ($1, $2, $3, $4, $5, $6, TRUE, TRUE) ON CONFLICT (code) DO NOTHING`,
      [DEFAULTS.code, DEFAULTS.batchNo, DATE_RE.test(DEFAULTS.code) ? DEFAULTS.code : null, DEFAULTS.seats, DEFAULTS.classTime, DEFAULTS.orientationTime]
    );
  }
  // Older batches that only exist on registrations (closed for admission, not current)
  await pool.query(
    `INSERT INTO fc_batches (code, batch_no, start_date, seats, admission_open, is_current)
          SELECT r.batch, COALESCE(MAX(r.batch_no), '01'),
                 CASE WHEN r.batch ~ '^\\d{4}-\\d{2}-\\d{2}$' THEN r.batch::date END, $1, FALSE, FALSE
            FROM fc_registrations r
           WHERE NOT EXISTS (SELECT 1 FROM fc_batches b WHERE b.code = r.batch)
           GROUP BY r.batch
     ON CONFLICT (code) DO NOTHING`,
    [DEFAULTS.seats]
  );
  invalidateBatchCache();
}

// The current batch is read on every registration and page view: cache it briefly.
let cache = null;
let cacheAt = 0;
export function invalidateBatchCache() {
  cache = null;
}

export async function currentBatch(db) {
  if (cache && Date.now() - cacheAt < 30_000) return cache;
  const { rows } = await db.query('SELECT * FROM fc_batches WHERE is_current LIMIT 1');
  cache = rows[0]
    ? toBatch(rows[0])
    : {
        id: null, code: DEFAULTS.code, batchNo: DEFAULTS.batchNo, startDate: DATE_RE.test(DEFAULTS.code) ? DEFAULTS.code : null,
        endDate: null, seats: DEFAULTS.seats, classTime: DEFAULTS.classTime, orientationTime: DEFAULTS.orientationTime,
        admissionOpen: true, isCurrent: true,
      };
  cacheAt = Date.now();
  return cache;
}

export async function batchByCode(db, code) {
  const { rows } = await db.query('SELECT * FROM fc_batches WHERE code = $1', [code]);
  return rows[0] ? toBatch(rows[0]) : null;
}

class BadRequest extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/** Validate the editable fields. `partial` = PATCH (only given fields). */
function readFields(body, partial) {
  const out = {};
  const has = (k) => body[k] !== undefined;
  if (!partial || has('startDate')) {
    if (!DATE_RE.test(body.startDate || '')) throw new BadRequest(400, 'Start date is required (YYYY-MM-DD).');
    out.start_date = body.startDate;
  }
  if (has('endDate')) {
    if (body.endDate !== null && body.endDate !== '' && !DATE_RE.test(body.endDate)) throw new BadRequest(400, 'End date must be YYYY-MM-DD.');
    out.end_date = body.endDate || null;
  }
  if (!partial || has('seats')) {
    const seats = Number(body.seats);
    if (!Number.isInteger(seats) || seats < 1 || seats > 1000) throw new BadRequest(400, 'Seats must be a whole number between 1 and 1000.');
    out.seats = seats;
  }
  if (!partial || has('batchNo')) {
    const no = String(body.batchNo ?? '').trim();
    if (!/^[A-Za-z0-9-]{1,10}$/.test(no)) throw new BadRequest(400, 'Batch no: 1–10 letters or numbers (printed on certificates), e.g. 02.');
    out.batch_no = no;
  }
  for (const [key, col, max] of [['classTime', 'class_time', 80], ['orientationTime', 'orientation_time', 40]]) {
    if (has(key)) {
      const v = String(body[key] ?? '').replace(/\s+/g, ' ').trim();
      if (v.length > max) throw new BadRequest(400, `${key} is too long.`);
      out[col] = v || null;
    }
  }
  if (has('admissionOpen')) out.admission_open = body.admissionOpen === true;
  return out;
}

export function registerBatchRoutes(app, { pool, requireAdmin }) {
  const limiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 300, standardHeaders: 'draft-7', legacyHeaders: false });
  const base = '/api/free-course/admin/batches';
  const guard = [limiter, requireAdmin];

  const wrap = (fn) => async (req, res) => {
    try {
      await fn(req, res);
    } catch (error) {
      if (error instanceof BadRequest) return res.status(error.status).json({ error: error.message });
      console.error(`Batches ${req.method} ${req.path} failed:`, error);
      res.status(500).json({ error: 'Server error. Please try again.' });
    }
  };

  async function list() {
    const { rows } = await pool.query(
      `SELECT b.*,
              (SELECT COUNT(*) FROM fc_registrations r WHERE r.batch = b.code)::int AS registrations,
              (SELECT COUNT(*) FROM fc_registrations r WHERE r.batch = b.code AND r.admission_paid)::int AS admitted,
              (SELECT COUNT(*) FROM lms_enrollments e WHERE e.batch = b.code)::int AS enrolled,
              (SELECT COUNT(*) FROM fc_certificates c JOIN fc_registrations r ON r.id = c.registration_id
                WHERE r.batch = b.code AND NOT c.revoked)::int AS certificates
         FROM fc_batches b
        ORDER BY b.is_current DESC, b.start_date DESC NULLS LAST, b.id DESC`
    );
    return rows.map((r) => ({
      ...toBatch(r),
      registrations: r.registrations,
      admitted: r.admitted,
      enrolled: r.enrolled,
      certificates: r.certificates,
      createdAt: r.created_at,
    }));
  }

  async function setCurrent(client, id) {
    await client.query('UPDATE fc_batches SET is_current = FALSE, updated_at = NOW() WHERE is_current AND id <> $1', [id]);
    await client.query('UPDATE fc_batches SET is_current = TRUE, updated_at = NOW() WHERE id = $1', [id]);
  }

  app.get(base, ...guard, wrap(async (req, res) => {
    res.json({ batches: await list() });
  }));

  app.post(base, ...guard, wrap(async (req, res) => {
    const body = req.body ?? {};
    const f = readFields(body, false);
    if (f.end_date && f.end_date < f.start_date) throw new BadRequest(400, 'End date cannot be before the start date.');
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      // Code = start date; add -2, -3… if two batches start the same day
      let code = f.start_date;
      for (let i = 2; (await client.query('SELECT 1 FROM fc_batches WHERE code = $1', [code])).rows[0]; i += 1) code = `${f.start_date}-${i}`;
      const { rows } = await client.query(
        `INSERT INTO fc_batches (code, batch_no, start_date, end_date, seats, class_time, orientation_time, admission_open)
              VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
        [code, f.batch_no, f.start_date, f.end_date ?? null, f.seats, f.class_time ?? DEFAULTS.classTime,
          f.orientation_time ?? DEFAULTS.orientationTime, f.admission_open ?? true]
      );
      if (body.makeCurrent === true) await setCurrent(client, rows[0].id);
      await client.query('COMMIT');
      invalidateBatchCache();
      res.status(201).json({ batches: await list(), created: code });
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }));

  app.patch(`${base}/:id`, ...guard, wrap(async (req, res) => {
    const id = Number(req.params.id);
    const { rows } = await pool.query(
      `SELECT b.*, (SELECT COUNT(*) FROM fc_registrations r WHERE r.batch = b.code AND r.admission_paid)::int AS admitted
         FROM fc_batches b WHERE b.id = $1`,
      [id]
    );
    const b = rows[0];
    if (!b) throw new BadRequest(404, 'Batch not found.');
    const f = readFields(req.body ?? {}, true);
    const start = f.start_date ?? iso(b.start_date);
    const end = f.end_date !== undefined ? f.end_date : iso(b.end_date);
    if (start && end && end < start) throw new BadRequest(400, 'End date cannot be before the start date.');
    if (f.seats !== undefined && f.seats < b.admitted) {
      throw new BadRequest(400, `${b.admitted} students have already paid admission in this batch, so seats cannot be less than ${b.admitted}.`);
    }
    const cols = Object.keys(f);
    if (cols.length) {
      await pool.query(
        `UPDATE fc_batches SET ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')}, updated_at = NOW() WHERE id = $1`,
        [id, ...cols.map((c) => f[c])]
      );
    }
    invalidateBatchCache();
    res.json({ batches: await list() });
  }));

  // Make this the batch new registrations go to (and the one shown on the website)
  app.post(`${base}/:id/current`, ...guard, wrap(async (req, res) => {
    const id = Number(req.params.id);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rows } = await client.query('SELECT id FROM fc_batches WHERE id = $1', [id]);
      if (!rows[0]) throw new BadRequest(404, 'Batch not found.');
      await setCurrent(client, id);
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => {});
      throw error;
    } finally {
      client.release();
    }
    invalidateBatchCache();
    res.json({ batches: await list() });
  }));

  // Only an empty, non-current batch can be deleted (e.g. created by mistake)
  app.delete(`${base}/:id`, ...guard, wrap(async (req, res) => {
    const id = Number(req.params.id);
    const { rows } = await pool.query(
      `SELECT b.is_current, (SELECT COUNT(*) FROM fc_registrations r WHERE r.batch = b.code)::int AS regs,
              (SELECT COUNT(*) FROM lms_enrollments e WHERE e.batch = b.code)::int AS enrolled
         FROM fc_batches b WHERE b.id = $1`,
      [id]
    );
    const b = rows[0];
    if (!b) throw new BadRequest(404, 'Batch not found.');
    if (b.is_current) throw new BadRequest(409, 'Make another batch current before deleting this one.');
    if (b.regs || b.enrolled) throw new BadRequest(409, 'This batch has registrations, so it cannot be deleted. Close its admission instead.');
    await pool.query('DELETE FROM fc_batches WHERE id = $1', [id]);
    invalidateBatchCache();
    res.json({ batches: await list() });
  }));
}
