// Outgoing email through the centre's own mail server (SMTP), set up by an admin in the staff portal.
// Sending never throws: a mail that cannot go out is logged and the caller carries on.

import crypto from 'node:crypto';
import nodemailer from 'nodemailer';

export const MAILER_SCHEMA = `
CREATE TABLE IF NOT EXISTS app_settings (
    key VARCHAR(60) PRIMARY KEY,
    value JSONB NOT NULL,
    updated_by VARCHAR(100),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS email_log (
    id SERIAL PRIMARY KEY,
    to_email VARCHAR(254) NOT NULL,
    kind VARCHAR(30) NOT NULL,
    subject VARCHAR(200) NOT NULL,
    status VARCHAR(10) NOT NULL,
    error VARCHAR(300),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS email_log_created_idx ON email_log (created_at DESC);
`;

const SETTINGS_KEY = 'smtp';
const EMAIL_RE = /^[^\s@<>()[\]\\,;:"]{1,64}@[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z]{2,}$/i;

/** "  Rahim@Mail.com " → "rahim@mail.com"; null when it is not an email address. */
export function cleanEmail(value) {
  const e = String(value ?? '').trim().toLowerCase();
  return e.length <= 254 && EMAIL_RE.test(e) ? e : null;
}

export const maskEmail = (e) => {
  if (!e) return '';
  const [user, domain] = e.split('@');
  return `${user.slice(0, 2)}${'*'.repeat(Math.max(user.length - 2, 1))}@${domain}`;
};

// ---------- the password is stored encrypted with a key made from ADMIN_KEY ----------

const secretKey = () => crypto.createHash('sha256').update(`smtp-password:${process.env.ADMIN_KEY || ''}`).digest();

function encrypt(text) {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', secretKey(), iv);
  const data = Buffer.concat([c.update(text, 'utf8'), c.final()]);
  return `v1:${iv.toString('base64')}:${c.getAuthTag().toString('base64')}:${data.toString('base64')}`;
}

function decrypt(blob) {
  try {
    const [v, iv, tag, data] = String(blob || '').split(':');
    if (v !== 'v1') return '';
    const d = crypto.createDecipheriv('aes-256-gcm', secretKey(), Buffer.from(iv, 'base64'));
    d.setAuthTag(Buffer.from(tag, 'base64'));
    return Buffer.concat([d.update(Buffer.from(data, 'base64')), d.final()]).toString('utf8');
  } catch {
    return ''; // ADMIN_KEY changed: the admin has to enter the password again
  }
}

// ---------- settings ----------

let cached = null; // { settings, transport }

async function loadSettings(pool) {
  const { rows } = await pool.query('SELECT value, updated_by, updated_at FROM app_settings WHERE key = $1', [SETTINGS_KEY]);
  return rows[0] ? { ...rows[0].value, updatedBy: rows[0].updated_by, updatedAt: rows[0].updated_at } : null;
}

/** Settings as the staff portal sees them (never the password). */
export async function publicSmtpSettings(pool) {
  const s = await loadSettings(pool);
  return {
    enabled: Boolean(s?.enabled),
    host: s?.host ?? '',
    port: s?.port ?? 587,
    security: s?.security ?? 'starttls',
    username: s?.username ?? '',
    hasPassword: Boolean(s?.password && decrypt(s.password)),
    fromEmail: s?.fromEmail ?? '',
    fromName: s?.fromName ?? 'Sombhabona iHub',
    replyTo: s?.replyTo ?? '',
    updatedBy: s?.updatedBy ?? null,
    updatedAt: s?.updatedAt ?? null,
  };
}

export class MailSettingsError extends Error {}

export async function saveSmtpSettings(pool, body, staffName) {
  const old = await loadSettings(pool);
  const host = String(body?.host ?? '').trim().slice(0, 200);
  const port = Number(body?.port);
  const security = ['tls', 'starttls', 'none'].includes(body?.security) ? body.security : 'starttls';
  const username = String(body?.username ?? '').trim().slice(0, 200);
  const fromEmail = cleanEmail(body?.fromEmail);
  const replyTo = body?.replyTo ? cleanEmail(body.replyTo) : '';
  const fromName = String(body?.fromName ?? '').replace(/[\r\n"<>]/g, '').trim().slice(0, 80) || 'Sombhabona iHub';
  if (!/^[a-z0-9.-]{3,200}$/i.test(host)) throw new MailSettingsError('Enter the mail server name, e.g. mail.example.com');
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new MailSettingsError('Enter a port between 1 and 65535 (usually 587 or 465).');
  if (!fromEmail) throw new MailSettingsError('Enter the sender address, e.g. no-reply@example.com');
  if (replyTo === null) throw new MailSettingsError('The reply-to address is not a valid email.');
  // An empty password field keeps the saved one
  const password = typeof body?.password === 'string' && body.password !== '' ? encrypt(body.password.slice(0, 500)) : old?.password ?? null;
  const value = { enabled: Boolean(body?.enabled), host, port, security, username, password, fromEmail, fromName, replyTo };
  await pool.query(
    `INSERT INTO app_settings (key, value, updated_by, updated_at) VALUES ($1, $2, $3, NOW())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_by = EXCLUDED.updated_by, updated_at = NOW()`,
    [SETTINGS_KEY, JSON.stringify(value), staffName ?? null]
  );
  cached = null;
}

async function transportFor(pool) {
  if (cached) return cached;
  const s = await loadSettings(pool);
  if (!s?.enabled || !s.host || !s.fromEmail) return null;
  const pass = s.password ? decrypt(s.password) : '';
  const transport = nodemailer.createTransport({
    host: s.host,
    port: s.port,
    secure: s.security === 'tls',
    requireTLS: s.security === 'starttls',
    ignoreTLS: s.security === 'none',
    auth: s.username ? { user: s.username, pass } : undefined,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 20_000,
  });
  cached = { settings: s, transport };
  return cached;
}

export async function mailConfigured(pool) {
  return Boolean(await transportFor(pool));
}

/** Send one email. Returns true when the mail server accepted it. */
export async function sendMail(pool, { to, subject, html, text, kind }) {
  const email = cleanEmail(to);
  if (!email) return false;
  let error = null;
  try {
    const t = await transportFor(pool);
    if (!t) {
      error = 'Email is not set up';
    } else {
      await t.transport.sendMail({
        from: { name: t.settings.fromName, address: t.settings.fromEmail },
        replyTo: t.settings.replyTo || undefined,
        to: email,
        subject,
        text,
        html,
      });
    }
  } catch (e) {
    error = String(e?.message || e).slice(0, 300);
    cached = null; // reconnect next time
  }
  await pool
    .query('INSERT INTO email_log (to_email, kind, subject, status, error) VALUES ($1, $2, $3, $4, $5)', [email, kind, subject.slice(0, 200), error ? 'failed' : 'sent', error])
    .catch(() => {});
  if (error) console.error(`Email (${kind}) to ${maskEmail(email)} failed:`, error);
  return !error;
}

// ---------- messages (Bangla, plain layout that works in every mail app) ----------

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const bn = (v) => String(v).replace(/\d/g, (d) => '০১২৩৪৫৬৭৮৯'[Number(d)]);
const taka = (n) => (Number(n) > 0 ? `৳${bn(Number(n).toLocaleString('en-US'))}` : 'ফ্রি');
const HELPLINE = '01835350647';

function layout(title, rows, footerNote = '') {
  const body = rows.map((r) => (typeof r === 'string' ? `<p style="margin:0 0 14px;line-height:1.7">${r}</p>` : r.html)).join('');
  return `<!doctype html><html><body style="margin:0;background:#f6f3ea;font-family:'Hind Siliguri',Arial,sans-serif;color:#0e2a22">
<table width="100%" cellpadding="0" cellspacing="0" style="background:#f6f3ea;padding:24px 12px"><tr><td align="center">
<table width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:18px;overflow:hidden">
<tr><td style="background:#0b6e4f;color:#ffffff;padding:20px 24px;font-size:18px;font-weight:bold">Sombhabona iHub · সম্ভাবনা ইনোভেশন হাব</td></tr>
<tr><td style="padding:24px"><h1 style="font-size:20px;margin:0 0 16px;color:#0b6e4f">${esc(title)}</h1>${body}</td></tr>
<tr><td style="padding:16px 24px;background:#f6f3ea;font-size:13px;color:#4a5d57">${footerNote ? `${footerNote}<br>` : ''}প্রশ্ন থাকলে কল করুন: ${HELPLINE}<br>এই ইমেইলটি স্বয়ংক্রিয়ভাবে পাঠানো হয়েছে।</td></tr>
</table></td></tr></table></body></html>`;
}

const box = (lines) => ({
  html: `<table cellpadding="0" cellspacing="0" style="width:100%;background:#e7f3ee;border-radius:12px;margin:0 0 16px"><tr><td style="padding:14px 16px;line-height:1.9">${lines
    .map(([k, v]) => `<b>${esc(k)}:</b> ${esc(v)}`)
    .join('<br>')}</td></tr></table>`,
});

const pinBox = (pin) => ({
  html: `<p style="margin:0 0 6px">আপনার PIN:</p><p style="font-size:30px;letter-spacing:8px;font-weight:bold;color:#0b6e4f;margin:0 0 16px;font-family:monospace">${esc(pin)}</p>`,
});

const button = (href, label) => ({
  html: `<p style="margin:8px 0 18px"><a href="${esc(href)}" style="display:inline-block;background:#ffc527;color:#0e2a22;text-decoration:none;font-weight:bold;padding:12px 22px;border-radius:999px">${esc(label)}</a></p>`,
});

const asText = (title, lines) => `${title}\n\n${lines.filter(Boolean).join('\n')}\n\nপ্রশ্ন থাকলে কল করুন: ${HELPLINE}`;

/** Login part of a message: a new PIN, or "use your PIN" for an existing login. */
function loginRows({ phone, email, pin, portalUrl }) {
  const rows = [box([['লগইন', email ? `${phone ?? ''}${phone ? ' অথবা ' : ''}${email}` : phone]])];
  if (pin) rows.push(pinBox(pin), 'PIN কাউকে জানাবেন না। লগইনের পর প্রোফাইল থেকে নিজের পছন্দের PIN দিতে পারবেন।');
  else rows.push(`আগের PIN দিয়েই লগইন করুন।${email ? ' PIN ভুলে গেলে লগইন পেজে “PIN ভুলে গেছেন?” চাপুন — নতুন PIN এই ইমেইলে আসবে।' : ''}`);
  rows.push(button(portalUrl, 'লার্নিং পোর্টালে লগইন করুন'));
  return rows;
}

export function purchaseMail({ name, courseTitle, batch, amount, orderId, login }) {
  const title = 'ভর্তি নিশ্চিত হয়েছে';
  const rows = [
    `প্রিয় ${esc(name)},`,
    `<b>${esc(courseTitle)}</b> কোর্সে আপনার ভর্তি সম্পন্ন হয়েছে। আপনাকে কোর্সে যুক্ত করা হয়েছে — এখনই লার্নিং পোর্টালে ক্লাসের স্লাইড, ভিডিও, ল্যাব ও কুইজ দেখতে পাবেন।`,
    box([['কোর্স', courseTitle], ['ব্যাচ', batch], ['পরিশোধ', taka(amount)], ['অর্ডার নম্বর', orderId]]),
    ...loginRows(login),
  ];
  return {
    subject: `ভর্তি নিশ্চিত: ${courseTitle}`,
    html: layout(title, rows),
    text: asText(title, [`প্রিয় ${name},`, `${courseTitle} কোর্সে আপনার ভর্তি সম্পন্ন হয়েছে।`, `ব্যাচ: ${batch}`, `পরিশোধ: ${taka(amount)}`, `অর্ডার নম্বর: ${orderId}`, `লগইন: ${login.email || login.phone}`, login.pin ? `PIN: ${login.pin}` : 'আগের PIN দিয়েই লগইন করুন।', `পোর্টাল: ${login.portalUrl}`]),
  };
}

export function enrolledMail({ name, courseTitle, batch, login }) {
  const title = 'আপনাকে কোর্সে ভর্তি করা হয়েছে';
  const rows = [
    `প্রিয় ${esc(name)},`,
    `সম্ভাবনা ইনোভেশন হাব থেকে আপনাকে <b>${esc(courseTitle)}</b> কোর্সে (ব্যাচ ${esc(batch)}) ভর্তি করা হয়েছে। নিচের তথ্য দিয়ে লার্নিং পোর্টালে লগইন করুন।`,
    ...loginRows(login),
  ];
  return {
    subject: `লগইন তথ্য: ${courseTitle}`,
    html: layout(title, rows),
    text: asText(title, [`প্রিয় ${name},`, `আপনাকে ${courseTitle} কোর্সে (ব্যাচ ${batch}) ভর্তি করা হয়েছে।`, `লগইন: ${login.email || login.phone}`, login.pin ? `PIN: ${login.pin}` : 'আগের PIN দিয়েই লগইন করুন।', `পোর্টাল: ${login.portalUrl}`]),
  };
}

export function signupMail({ name, email, phone, pin, portalUrl }) {
  const title = 'আপনার অ্যাকাউন্ট তৈরি হয়েছে';
  return {
    subject: 'Sombhabona iHub — আপনার লগইন PIN',
    html: layout(title, [`প্রিয় ${esc(name)},`, 'লার্নিং পোর্টালে আপনার অ্যাকাউন্ট তৈরি হয়েছে। এখন থেকে কোর্স কিনতে, ক্লাস করতে ও সার্টিফিকেট দেখতে পারবেন।', ...loginRows({ phone, email, pin, portalUrl })]),
    text: asText(title, [`প্রিয় ${name},`, 'লার্নিং পোর্টালে আপনার অ্যাকাউন্ট তৈরি হয়েছে।', `লগইন: ${email} অথবা ${phone}`, `PIN: ${pin}`, `পোর্টাল: ${portalUrl}`]),
  };
}

/** Sign-up tried with an email or mobile that already has a login. */
export function accountExistsMail({ name, portalUrl }) {
  const title = 'আপনার আগে থেকেই অ্যাকাউন্ট আছে';
  const lines = ['এই ইমেইল বা মোবাইল নম্বরে লার্নিং পোর্টালে আগে থেকেই একটি অ্যাকাউন্ট আছে, তাই নতুন অ্যাকাউন্ট খোলা হয়নি।', 'PIN মনে না থাকলে লগইন পেজে “PIN ভুলে গেছেন?” চাপুন। ইমেইল যুক্ত না থাকলে সেন্টারে যোগাযোগ করুন।'];
  return {
    subject: 'Sombhabona iHub — অ্যাকাউন্ট আগে থেকেই আছে',
    html: layout(title, [`প্রিয় ${esc(name)},`, ...lines, button(portalUrl, 'লগইন পেজে যান')], 'আপনি এই চেষ্টা না করে থাকলে এই ইমেইলটি উপেক্ষা করুন।'),
    text: asText(title, [`প্রিয় ${name},`, ...lines, `পোর্টাল: ${portalUrl}`]),
  };
}

export function pinResetMail({ name, pin, portalUrl, hours }) {
  const title = 'আপনার নতুন PIN';
  const lines = [`এই PIN টি ${bn(hours)} ঘণ্টা পর্যন্ত কাজ করবে। নতুন PIN দিয়ে একবার লগইন করলে সেটিই আপনার PIN হয়ে যাবে।`];
  return {
    subject: 'Sombhabona iHub — নতুন PIN',
    html: layout(title, [`প্রিয় ${esc(name)},`, 'আপনার অনুরোধে লার্নিং পোর্টালের জন্য একটি নতুন PIN তৈরি করা হয়েছে।', pinBox(pin), ...lines, button(portalUrl, 'লগইন করুন')], 'আপনি PIN চাননি? তাহলে কিছু করার দরকার নেই — আগের PIN দিয়েই লগইন করতে পারবেন।'),
    text: asText(title, [`প্রিয় ${name},`, `নতুন PIN: ${pin}`, ...lines, `পোর্টাল: ${portalUrl}`]),
  };
}

export function pinByStaffMail({ name, pin, phone, email, portalUrl }) {
  const title = 'আপনার নতুন PIN';
  return {
    subject: 'Sombhabona iHub — নতুন PIN',
    html: layout(title, [`প্রিয় ${esc(name)},`, 'সেন্টার থেকে আপনার লার্নিং পোর্টালের PIN নতুন করে দেওয়া হয়েছে। আগের PIN আর কাজ করবে না।', ...loginRows({ phone, email, pin, portalUrl })]),
    text: asText(title, [`প্রিয় ${name},`, `নতুন PIN: ${pin}`, `পোর্টাল: ${portalUrl}`]),
  };
}

export function freeRegistrationMail({ name, regNo, batch, startDate, paid, amount }) {
  const title = paid ? 'রেজিস্ট্রেশন ও ভর্তি ফি নিশ্চিত হয়েছে' : 'রেজিস্ট্রেশন সম্পন্ন হয়েছে';
  const rows = [
    `প্রিয় ${esc(name)},`,
    `ফ্রি কম্পিউটার কোর্সে আপনার রেজিস্ট্রেশন সম্পন্ন হয়েছে।${paid ? ' ভর্তি ফি পাওয়া গেছে — আপনার আসন নিশ্চিত।' : ' ওরিয়েন্টেশনের দিন সেন্টারে ভর্তি ফি দিয়ে আসন নিশ্চিত করুন।'}`,
    box([['রেজিস্ট্রেশন নম্বর', regNo], ['ব্যাচ', batch], ...(startDate ? [['শুরু', startDate]] : []), ...(paid ? [['পরিশোধ', taka(amount)]] : [])]),
    'ক্লাস শুরুর আগে লার্নিং পোর্টালের লগইন তথ্য আলাদা ইমেইলে পাঠানো হবে।',
  ];
  return {
    subject: `${title} — ${regNo}`,
    html: layout(title, rows),
    text: asText(title, [`প্রিয় ${name},`, `রেজিস্ট্রেশন নম্বর: ${regNo}`, `ব্যাচ: ${batch}`, paid ? `পরিশোধ: ${taka(amount)}` : 'ওরিয়েন্টেশনের দিন ভর্তি ফি দিন।']),
  };
}

/** "I'll pay cash at the centre": what to bring and what happens next. */
export function cashRequestMail({ name, courseTitle, batch, amount, orderId }) {
  const title = 'রেজিস্ট্রেশন সম্পন্ন হয়েছে';
  const lines = [`সেন্টারে ${taka(amount)} ফি পরিশোধ করলে আপনাকে কোর্সে যুক্ত করা হবে এবং লার্নিং পোর্টালের লগইন তথ্য দেওয়া হবে। পরিশোধের সময় রেজিস্ট্রেশন নম্বরটি বলুন।`];
  return {
    subject: `রেজিস্ট্রেশন সম্পন্ন: ${courseTitle}`,
    html: layout(title, [
      `প্রিয় ${esc(name)},`,
      `<b>${esc(courseTitle)}</b> কোর্সে আপনার রেজিস্ট্রেশন সম্পন্ন হয়েছে।`,
      box([['কোর্স', courseTitle], ['ব্যাচ', batch], ['সেন্টারে পরিশোধ করতে হবে', taka(amount)], ['রেজিস্ট্রেশন নম্বর', orderId]]),
      ...lines,
      'ঠিকানা: ৭৫৬ আয়শা টাওয়ার (৪র্থ তলা), শেওড়াপাড়া, মিরপুর, ঢাকা।',
    ]),
    text: asText(title, [`প্রিয় ${name},`, `${courseTitle} কোর্সে আপনার রেজিস্ট্রেশন সম্পন্ন হয়েছে।`, `ব্যাচ: ${batch}`, `সেন্টারে পরিশোধ করতে হবে: ${taka(amount)}`, `রেজিস্ট্রেশন নম্বর: ${orderId}`, ...lines]),
  };
}

/** A notice from the centre (plain text; line breaks kept). */
export function noticeMail({ name, title, body, portalUrl }) {
  const paras = String(body).split(/\n{2,}/).map((p) => esc(p).replace(/\n/g, '<br>'));
  return {
    subject: `নোটিশ: ${title}`,
    html: layout(title, [`প্রিয় ${esc(name)},`, ...paras, button(portalUrl, 'লার্নিং পোর্টালে দেখুন')]),
    text: asText(title, [`প্রিয় ${name},`, String(body), `পোর্টাল: ${portalUrl}`]),
  };
}

/** Money receipt for one received payment (built by receipts.js). */
export function receiptMail(r, { logoUrl = null } = {}) {
  const tk = (n) => `৳${Number(n).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
  const date = new Date(r.date).toLocaleString('en-GB', { timeZone: 'Asia/Dhaka', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const cell = 'padding:8px 10px;border-bottom:1px solid #e2e8e5';
  const lines = [
    ...r.items.map((i) => [`${i.labelBn} / ${i.label}`, tk(i.amount)]),
    ...(r.discount > 0 ? [[`ছাড় / Discount${r.coupon ? ` (${r.coupon})` : ''}`, `−${tk(r.discount)}`]] : []),
  ];
  const details = [
    ['রসিদ নং / Receipt no.', r.receiptNo],
    ['তারিখ / Date', date],
    ['নাম / Name', r.name],
    ['মোবাইল / Phone', r.phone],
    ['কোর্স / Course', r.courseBn],
    ['ব্যাচ / Batch', r.batch],
    ...(r.regNo ? [['রেজি. নং / Reg. no.', r.regNo]] : []),
    ['পরিশোধ / Paid by', r.paidBy],
    ...(r.trxId ? [['ট্রানজেকশন / Transaction ID', r.trxId]] : []),
    ...(r.receivedBy ? [['গ্রহণকারী / Received by', r.receivedBy]] : []),
  ];
  const table = {
    html: `<table cellpadding="0" cellspacing="0" style="width:100%;border:1px solid #e2e8e5;border-radius:12px;margin:0 0 16px;font-size:14px">
${details.map(([k, v]) => `<tr><td style="${cell};color:#4a5d57;width:42%">${esc(k)}</td><td style="${cell}">${esc(v)}</td></tr>`).join('')}
</table>
<table cellpadding="0" cellspacing="0" style="width:100%;border:1px solid #e2e8e5;border-radius:12px;margin:0 0 8px;font-size:14px">
<tr style="background:#e7f3ee"><td style="${cell};font-weight:bold">বিবরণ / Description</td><td style="${cell};font-weight:bold;text-align:right">টাকা / Amount</td></tr>
${lines.map(([k, v]) => `<tr><td style="${cell}">${esc(k)}</td><td style="${cell};text-align:right">${esc(v)}</td></tr>`).join('')}
<tr><td style="padding:10px;font-weight:bold">মোট পরিশোধ / Total paid</td><td style="padding:10px;font-weight:bold;text-align:right;color:#0b6e4f;font-size:16px">${esc(tk(r.total))}</td></tr>
</table>
<p style="margin:0 0 16px;font-size:13px;color:#4a5d57">In words: <b>${esc(r.inWords)}</b></p>`,
  };
  const title = 'মানি রিসিপ্ট / Money Receipt';
  return {
    subject: `মানি রিসিপ্ট ${r.receiptNo} — ${tk(r.total)}`,
    html: layout(title, [
      ...(logoUrl ? [{ html: `<p style="margin:0 0 16px"><img src="${esc(logoUrl)}" alt="Sombhabona Innovation Hub" width="180" style="display:block;width:180px;max-width:100%;height:auto;border:0"></p>` }] : []),
      `প্রিয় ${esc(r.name)},`, 'আপনার পরিশোধের জন্য ধন্যবাদ। নিচে আপনার মানি রিসিপ্ট দেওয়া হলো। লার্নিং পোর্টালে প্রোফাইলের “পেমেন্ট ইতিহাস” অংশ থেকেও রসিদটি দেখে প্রিন্ট করতে পারবেন।', table], `${esc(r.org.name)} · ${esc(r.org.address)}`),
    text: asText(title, [`প্রিয় ${r.name},`, ...details.map(([k, v]) => `${k}: ${v}`), '', ...lines.map(([k, v]) => `${k}: ${v}`), `মোট পরিশোধ / Total paid: ${tk(r.total)}`, `In words: ${r.inWords}`]),
  };
}

export function testMail() {
  const title = 'ইমেইল সেটিংস ঠিক আছে';
  return {
    subject: 'Sombhabona iHub — test email',
    html: layout(title, ['This test email shows that the mail server settings in the staff portal work. Students will now receive purchase, login and PIN emails.']),
    text: 'This test email shows that the mail server settings in the staff portal work.',
  };
}

/** Learning portal address, for links in emails. */
export const portalUrl = (base) => `${String(base || process.env.PUBLIC_SITE_URL || '').replace(/\/+$/, '')}/learn/`;

/** Plain-English next step for a failed test email. */
export function mailErrorHint(error, s) {
  const e = String(error);
  const port = s?.port;
  if (/ECONNREFUSED/.test(e)) return `nothing on ${s?.host ?? 'the server'} accepts connections on port ${port}. Check the port (465 with SSL/TLS, 587 with STARTTLS), that the host name is the mail server, and that the mail server allows this web server's IP address.`;
  if (/ETIMEDOUT|ESOCKET.*timeout|Greeting never received|Connection timeout/i.test(e)) return `no answer on port ${port}: a firewall is probably blocking it (some hosting providers block outgoing mail ports). Try the other port or ask your hosting provider.`;
  if (/ENOTFOUND|EAI_AGAIN/.test(e)) return 'the server name could not be found. Check the host name for typos.';
  if (/EAUTH|535|534|Invalid login|authentication/i.test(e)) return 'the username or password was refused. Re-enter the password (for Gmail, use an App Password).';
  if (/wrong version number|ssl3_get_record|EPROTO/i.test(e)) return port === 587 ? 'use STARTTLS with port 587 (SSL/TLS is for port 465).' : 'the security setting does not match the port: SSL/TLS goes with 465, STARTTLS with 587.';
  if (/self.signed|certificate|CERT_/i.test(e)) return "the mail server's security certificate is not valid for this host name. Use the exact host name from your provider.";
  if (/sender|from address|553|550|5\.7\.1/i.test(e)) return 'the mail server refused the sender address. Use an address on the account you log in with.';
  return '';
}

// ---------- staff portal: Email settings (admins only) ----------

export function registerEmailRoutes(app, { pool, requireAdmin, limiter }) {
  const base = '/api/lms/admin/email';
  const guard = [limiter, requireAdmin];

  app.get(`${base}/settings`, ...guard, async (req, res) => {
    try {
      res.json({ settings: await publicSmtpSettings(pool), keyOk: (process.env.ADMIN_KEY || '').length >= 32 });
    } catch (e) {
      console.error('Email settings read failed:', e);
      res.status(500).json({ error: 'Could not load the email settings.' });
    }
  });

  app.put(`${base}/settings`, ...guard, async (req, res) => {
    try {
      await saveSmtpSettings(pool, req.body, req.staff?.name);
      res.json({ settings: await publicSmtpSettings(pool) });
    } catch (e) {
      if (e instanceof MailSettingsError) return res.status(400).json({ error: e.message });
      console.error('Email settings save failed:', e);
      res.status(500).json({ error: 'Could not save the email settings.' });
    }
  });

  // Connect and send a test message (also reports the server's answer when it fails)
  app.post(`${base}/test`, ...guard, async (req, res) => {
    const to = cleanEmail(req.body?.to);
    if (!to) return res.status(400).json({ error: 'Enter the address to send the test to.' });
    if (!(await mailConfigured(pool))) return res.status(409).json({ error: 'Save the settings with “Send emails” switched on first.' });
    const ok = await sendMail(pool, { to, kind: 'test', ...testMail() });
    if (ok) return res.json({ sent: true });
    const { rows } = await pool.query(`SELECT error FROM email_log WHERE kind = 'test' ORDER BY id DESC LIMIT 1`);
    const raw = rows[0]?.error ?? 'unknown error';
    const hint = mailErrorHint(raw, await publicSmtpSettings(pool));
    res.status(502).json({ error: `The mail server did not accept the message: ${raw}${hint ? ` — ${hint}` : ''}` });
  });

  app.get(`${base}/log`, ...guard, async (req, res) => {
    try {
      const { rows } = await pool.query('SELECT id, to_email, kind, subject, status, error, created_at FROM email_log ORDER BY id DESC LIMIT 100');
      res.json({ log: rows.map((r) => ({ id: r.id, to: r.to_email, kind: r.kind, subject: r.subject, status: r.status, error: r.error, createdAt: r.created_at })) });
    } catch (e) {
      console.error('Email log read failed:', e);
      res.status(500).json({ error: 'Could not load the email log.' });
    }
  });
}
