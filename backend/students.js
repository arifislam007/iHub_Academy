// Student accounts on the learning portal: sign up with email, "Forgot PIN" by email,
// profile picture and email address. Login itself is in lms.js.

import crypto from 'node:crypto';
import path from 'node:path';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import express from 'express';
import rateLimit from 'express-rate-limit';
import { normalizePhone, siteUrl } from './freeCourse.js';
import { hashSecret, checkSecret, HttpError } from './authUtil.js';
import { generatePin, UPLOAD_ROOT } from './lms.js';
import { cleanEmail, mailConfigured, sendMail, signupMail, accountExistsMail, pinResetMail, portalUrl } from './mailer.js';

const RESET_HOURS = 24;
const MAX_PHOTO = 2 * 1024 * 1024;
const PHOTO_DIR = path.join(UPLOAD_ROOT, 'students');

// The same answer whatever happened, so nobody can learn which emails or numbers have an account
const SIGNUP_DONE = 'আপনার ইমেইলে লগইন তথ্য পাঠানো হয়েছে। ইনবক্স (না পেলে স্প্যাম ফোল্ডার) দেখুন।';
const RESET_DONE = 'এই ইমেইলে কোনো অ্যাকাউন্ট থাকলে নতুন PIN পাঠানো হয়েছে। ইনবক্স (না পেলে স্প্যাম ফোল্ডার) দেখুন।';

export function registerStudentAccountRoutes(app, { pool, requireStudent, requireLmsHeader }) {
  const limit = (windowMs, n, message) => rateLimit({ windowMs, limit: n, standardHeaders: 'draft-7', legacyHeaders: false, message: { error: message } });
  const signupLimiter = limit(60 * 60 * 1000, 10, 'অনেকবার চেষ্টা করা হয়েছে। এক ঘণ্টা পর আবার চেষ্টা করুন।');
  const resetLimiter = limit(15 * 60 * 1000, 5, 'অনেকবার চেষ্টা করা হয়েছে। ১৫ মিনিট পর আবার চেষ্টা করুন।');

  const wrap = (fn) => async (req, res) => {
    try {
      await fn(req, res);
    } catch (error) {
      if (error instanceof HttpError) return res.status(error.status).json({ error: error.message });
      console.error(`Student account ${req.method} ${req.path} failed:`, error);
      res.status(500).json({ error: 'সার্ভারে সমস্যা হয়েছে। আবার চেষ্টা করুন।' });
    }
  };

  const mailOff = () => new HttpError(503, 'এই মুহূর্তে ইমেইল পাঠানো যাচ্ছে না। কিছুক্ষণ পর চেষ্টা করুন অথবা 01835350647 নম্বরে কল করুন।');

  // ----- sign up: the PIN goes to the email, which also proves the address is theirs -----

  app.post('/api/lms/signup', signupLimiter, requireLmsHeader, wrap(async (req, res) => {
    if (req.body?.website) return res.status(201).json({ message: SIGNUP_DONE }); // honeypot
    const name = String(req.body?.name ?? '').replace(/\s+/g, ' ').trim();
    const email = cleanEmail(req.body?.email);
    const phone = normalizePhone(String(req.body?.phone ?? '').replace(/[০-৯]/g, (d) => String('০১২৩৪৫৬৭৮৯'.indexOf(d))));
    if (name.length < 2 || name.length > 100) throw new HttpError(400, 'সঠিক নাম লিখুন।');
    if (!email) throw new HttpError(400, 'সঠিক ইমেইল ঠিকানা লিখুন।');
    if (!phone) throw new HttpError(400, 'সঠিক মোবাইল নম্বর লিখুন (যেমন 01XXXXXXXXX)।');
    if (!(await mailConfigured(pool))) throw mailOff();
    const portal = portalUrl(siteUrl(req));

    const existing = await pool.query('SELECT id, name, email FROM lms_students WHERE lower(email) = $1 OR phone = $2', [email, phone]);
    if (existing.rows[0]) {
      // Tell the owner of this email, not the person on the page
      await sendMail(pool, { to: email, kind: 'signup-exists', ...accountExistsMail({ name, portalUrl: portal }) });
      return res.status(201).json({ message: SIGNUP_DONE });
    }

    const pin = generatePin();
    let student;
    try {
      ({ rows: [student] } = await pool.query(
        `INSERT INTO lms_students (phone, name, email, pin_hash, signed_up_at) VALUES ($1, $2, $3, $4, NOW()) RETURNING id`,
        [phone, name, email, await hashSecret(pin)]
      ));
    } catch (error) {
      if (error.code === '23505') return res.status(201).json({ message: SIGNUP_DONE }); // signed up a moment ago
      throw error;
    }
    const sent = await sendMail(pool, { to: email, kind: 'signup', ...signupMail({ name, email, phone, pin, portalUrl: portal }) });
    if (!sent) {
      // No PIN reached them: undo, so they can try again
      await pool.query('DELETE FROM lms_students WHERE id = $1 AND NOT EXISTS (SELECT 1 FROM lms_enrollments WHERE student_id = $1)', [student.id]);
      throw new HttpError(502, 'ইমেইল পাঠানো যায়নি। ইমেইল ঠিকানাটি দেখে আবার চেষ্টা করুন অথবা 01835350647 নম্বরে কল করুন।');
    }
    res.status(201).json({ message: SIGNUP_DONE });
  }));

  // ----- forgot PIN: a new PIN by email; the old one keeps working until the new one is used -----

  app.post('/api/lms/pin-reset', resetLimiter, requireLmsHeader, wrap(async (req, res) => {
    const email = cleanEmail(req.body?.email);
    if (!email) throw new HttpError(400, 'অ্যাকাউন্টে দেওয়া ইমেইল ঠিকানাটি লিখুন।');
    if (!(await mailConfigured(pool))) throw mailOff();
    const { rows } = await pool.query('SELECT id, name, pending_pin_expires FROM lms_students WHERE lower(email) = $1', [email]);
    const st = rows[0];
    // At most one new PIN every 2 minutes per account
    const recent = st?.pending_pin_expires && new Date(st.pending_pin_expires).getTime() - RESET_HOURS * 3600e3 > Date.now() - 120e3;
    if (st && !recent) {
      const pin = generatePin();
      await pool.query(
        `UPDATE lms_students SET pending_pin_hash = $2, pending_pin_expires = NOW() + make_interval(hours => $3), failed_logins = 0, locked_until = NULL WHERE id = $1`,
        [st.id, await hashSecret(pin), RESET_HOURS]
      );
      await sendMail(pool, { to: email, kind: 'pin-reset', ...pinResetMail({ name: st.name, pin, hours: RESET_HOURS, portalUrl: portalUrl(siteUrl(req)) }) });
    }
    res.json({ message: RESET_DONE });
  }));

  // ----- profile picture (JPG / PNG / WebP up to 2 MB, checked by its first bytes) -----

  app.post('/api/lms/me/photo', requireStudent, requireLmsHeader, express.raw({ type: () => true, limit: MAX_PHOTO }), wrap(async (req, res) => {
    const buf = req.body;
    if (!Buffer.isBuffer(buf) || buf.length < 100) throw new HttpError(400, 'একটি ছবি বেছে নিন।');
    let ext = null;
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) ext = 'jpg';
    else if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) ext = 'png';
    else if (buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') ext = 'webp';
    if (!ext) throw new HttpError(400, 'JPG, PNG বা WebP ছবি দিন।');
    const name = `${crypto.randomUUID()}.${ext}`;
    await mkdir(PHOTO_DIR, { recursive: true });
    await writeFile(path.join(PHOTO_DIR, name), buf);
    const old = (await pool.query('SELECT photo_file FROM lms_students WHERE id = $1', [req.student.id])).rows[0]?.photo_file;
    await pool.query('UPDATE lms_students SET photo_file = $2, updated_at = NOW() WHERE id = $1', [req.student.id, name]);
    if (old) await rm(path.join(PHOTO_DIR, old), { force: true });
    res.status(201).json({ photoUrl: `/api/lms/me/photo?v=${name.slice(0, 8)}` });
  }));

  app.delete('/api/lms/me/photo', requireStudent, requireLmsHeader, wrap(async (req, res) => {
    const old = req.student.photo_file;
    await pool.query('UPDATE lms_students SET photo_file = NULL, updated_at = NOW() WHERE id = $1', [req.student.id]);
    if (old) await rm(path.join(PHOTO_DIR, old), { force: true });
    res.json({ photoUrl: null });
  }));

  app.get('/api/lms/me/photo', requireStudent, (req, res) => {
    const file = req.student.photo_file;
    if (!file || !/^[\w-]+\.(jpg|png|webp)$/.test(file)) return res.status(404).end();
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.type(path.extname(file).slice(1));
    res.sendFile(path.join(PHOTO_DIR, file), (err) => {
      if (err && !res.headersSent) res.status(404).end();
    });
  });

  // ----- email address (confirmed with the current PIN) -----

  app.post('/api/lms/me/email', requireStudent, requireLmsHeader, wrap(async (req, res) => {
    const email = cleanEmail(req.body?.email);
    if (!email) throw new HttpError(400, 'সঠিক ইমেইল ঠিকানা লিখুন।');
    const { rows } = await pool.query('SELECT pin_hash FROM lms_students WHERE id = $1', [req.student.id]);
    if (!(await checkSecret(String(req.body?.pin ?? ''), rows[0]?.pin_hash))) throw new HttpError(400, 'PIN সঠিক নয়।');
    const taken = await pool.query('SELECT 1 FROM lms_students WHERE lower(email) = $1 AND id <> $2', [email, req.student.id]);
    if (taken.rows[0]) throw new HttpError(409, 'এই ইমেইলটি অন্য একটি অ্যাকাউন্টে আছে।');
    await pool.query('UPDATE lms_students SET email = $2, updated_at = NOW() WHERE id = $1', [req.student.id, email]);
    res.json({ email });
  }));
}
