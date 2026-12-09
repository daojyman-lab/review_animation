import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { cookies, headers } from 'next/headers';
import { all, get, id, now, run } from './db';

export const SESSION_COOKIE = 'fr_session';
const SESSION_DAYS = 30;

export type User = { id: string; email: string; name: string };

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, 32);
  return `${salt.toString('base64')}:${hash.toString('base64')}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [salt, hash] = stored.split(':');
  if (!salt || !hash) return false;
  const expected = Buffer.from(hash, 'base64');
  const actual = scryptSync(password, Buffer.from(salt, 'base64'), expected.length);
  return timingSafeEqual(expected, actual);
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function createUser(email: string, name: string, password: string): User {
  const user = { id: id('u_'), email: normalizeEmail(email), name: name.trim() };
  run('INSERT INTO users (id, email, name, pw_hash, created_at) VALUES (?, ?, ?, ?, ?)',
    user.id, user.email, user.name, hashPassword(password), now());
  return user;
}

export function findUserByEmail(email: string) {
  return get<User & { pw_hash: string }>('SELECT * FROM users WHERE email = ?', normalizeEmail(email));
}

export function createSession(userId: string): { token: string; expires: Date } {
  const token = randomBytes(32).toString('base64url');
  const expires = new Date(now() + SESSION_DAYS * 86_400_000);
  run('INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)', token, userId, expires.getTime());
  return { token, expires };
}

export async function setSessionCookie(userId: string) {
  const { token, expires } = createSession(userId);
  // Mark the cookie secure only when the browser really is on HTTPS. The page's own origin is the
  // best signal; a proxy header alone can claim https while the browser is on plain http (the cookie
  // would then be dropped and login would silently loop).
  const list = await headers();
  const origin = list.get('origin');
  const proto = list.get('x-forwarded-proto')?.split(',')[0].trim();
  const https = origin && origin !== 'null' ? origin.startsWith('https://') : proto === 'https';
  (await cookies()).set(SESSION_COOKIE, token, { httpOnly: true, sameSite: 'lax', path: '/', expires,
    secure: process.env.COOKIE_SECURE === '1' || https });
}

export async function clearSession() {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (token) run('DELETE FROM sessions WHERE token = ?', token);
  store.delete(SESSION_COOKIE);
}

export async function currentUser(): Promise<User | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const row = get<User & { expires_at: number }>(
    'SELECT u.id, u.email, u.name, s.expires_at FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ?', token);
  if (!row || row.expires_at < now()) return null;
  return { id: row.id, email: row.email, name: row.name };
}

export function userNames(ids: string[]): Map<string, string> {
  if (ids.length === 0) return new Map();
  const rows = all<{ id: string; name: string }>(`SELECT id, name FROM users WHERE id IN (${ids.map(() => '?').join(',')})`, ...ids);
  return new Map(rows.map((row) => [row.id, row.name]));
}
