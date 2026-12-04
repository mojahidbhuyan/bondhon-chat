import crypto from 'crypto';
import { loadUsers, publicUser } from './store';

export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return 'scrypt$' + salt + '$' + hash;
}
export function verifyPassword(password, stored) {
  try {
    const [, salt, hash] = stored.split('$');
    const test = crypto.scryptSync(password, salt, 64).toString('hex');
    return crypto.timingSafeEqual(Buffer.from(hash, 'hex'), Buffer.from(test, 'hex'));
  } catch { return false; }
}
export function normalizeLogin(v) {
  v = String(v || '').trim();
  if (v.includes('@')) return v.toLowerCase();
  return v.replace(/[\s-]/g, '');
}
export const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization',
};
export function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', ...CORS_HEADERS } });
}
function bearer(req) {
  const h = req.headers.get('authorization') || '';
  if (h.startsWith('Bearer ')) return h.slice(7);
  const c = req.headers.get('cookie') || '';
  const m = c.match(/fc_session=([^;]+)/);
  return m ? decodeURIComponent(m[1]) : null;
}
export async function getAuthUser(req) {
  const token = bearer(req);
  if (!token) return null;
  const db = await loadUsers();
  const s = db.sessions.find(x => x.token === token && x.expiresAt > Date.now());
  if (!s) return null;
  const u = db.users.find(x => x.id === s.userId && !x.blocked);
  if (!u) return null;
  return { ...publicUser(u), _db: db, _token: token };
}
export async function createSession(db, userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const expiresAt = Date.now() + 30 * 24 * 60 * 60 * 1000;
  db.sessions = db.sessions.filter(s => s.expiresAt > Date.now());
  db.sessions.push({ token, userId, expiresAt });
  // NOTE: no save here - the caller saves the doc once (register/login both
  // saveUsers after this). Saving twice cost an extra Neon round trip per
  // auth request, which matters when Neon free tier is waking from sleep.
  return { token, expiresAt };
}
export function sessionCookie(token, expiresAt) {
  return 'fc_session=' + encodeURIComponent(token) + '; Path=/; HttpOnly; SameSite=Lax; Expires=' + new Date(expiresAt).toUTCString();
}
export async function requireAuth(req) {
  const user = await getAuthUser(req);
  if (!user) return { error: json({ error: 'Please log in' }, 401) };
  return { user };
}
