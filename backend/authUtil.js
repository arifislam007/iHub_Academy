// Shared helpers for password/PIN hashing, session tokens and cookies (staff portal and student LMS).
import crypto from 'node:crypto';
import { promisify } from 'node:util';

const scrypt = promisify(crypto.scrypt);

export const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

export const newToken = () => crypto.randomBytes(32).toString('base64url');

/** "scrypt$<salt hex>$<key hex>" */
export async function hashSecret(secret) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(secret, salt, 32);
  return `scrypt$${salt.toString('hex')}$${key.toString('hex')}`;
}

const DUMMY_HASH = `scrypt$${'0'.repeat(32)}$${'0'.repeat(64)}`;

/** Constant-time check. Always runs the hash, even without a stored value, so timing does not reveal unknown users. */
export async function checkSecret(secret, stored) {
  const [scheme, saltHex, keyHex] = String(stored || DUMMY_HASH).split('$');
  if (scheme !== 'scrypt' || !saltHex || !keyHex) return false;
  const key = await scrypt(String(secret), Buffer.from(saltHex, 'hex'), 32);
  const expected = Buffer.from(keyHex, 'hex');
  return expected.length === key.length && crypto.timingSafeEqual(expected, key) && Boolean(stored);
}

export function readCookie(req, name) {
  const header = req.headers.cookie || '';
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

export function makeCookie(req, { name, value, path, maxAge, sameSite = 'Lax' }) {
  const parts = [`${name}=${value}`, `Path=${path}`, 'HttpOnly', `SameSite=${sameSite}`, `Max-Age=${maxAge}`];
  if (req.secure) parts.push('Secure');
  return parts.join('; ');
}

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
