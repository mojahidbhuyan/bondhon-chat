import { updateUsersDoc, publicUser, newId, loadMeta, saveMeta } from '@/lib/store';
import { hashPassword, normalizeLogin, json, createSession } from '@/lib/auth';

const COLORS = ['#229ED9', '#e91e63', '#4caf50', '#ff9800', '#9c27b0', '#009688'];
export async function POST(req) {
  const { name, login, password } = await req.json().catch(() => ({}));
  if (!name || !String(name).trim()) return json({ error: 'Enter your name' }, 400);
  if (!login || !String(login).trim()) return json({ error: 'Enter an email or phone number' }, 400);
  if (!password || String(password).length < 4) return json({ error: 'Password must be at least 4 characters' }, 400);
  const norm = normalizeLogin(login);
  // One CAS write for the whole registration: two phones registering at
  // the same moment can no longer overwrite each other, and the first
  // account is still reliably the Owner.
  let created = null;
  const res = await updateUsersDoc(async (db) => {
    if (db.users.some(u => u.login === norm)) { created = { dup: true }; return false; }
    const isFirst = db.users.length === 0;
    const user = { id: newId('u'), name: String(name).trim().slice(0, 40), login: norm, passwordHash: hashPassword(String(password)), role: isFirst ? 'owner' : 'member', blocked: false, color: COLORS[db.users.length % COLORS.length], createdAt: Date.now(), lastLoginAt: Date.now() };
    db.users.push(user);
    db.logins.push({ userId: user.id, name: user.name, login: user.login, at: Date.now(), via: 'register' });
    const sess = await createSession(db, user.id);
    created = { user, token: sess.token, isOwner: isFirst };
    return true;
  });
  if (created && created.dup) return json({ error: 'An account with this email/phone already exists' }, 400);
  if (!res.ok || !created) return json({ error: 'Could not create the account. Please try again.' }, 500);
  // A new member joins the built-in Bondhon Group automatically, as
  // before - but only if the Owner has not customised its member list
  // (no list = everyone is a member anyway, nothing to do).
  try {
    const meta = await loadMeta();
    if (Array.isArray(meta.builtinMembers) && !meta.builtinMembers.includes(created.user.id)) {
      meta.builtinMembers.push(created.user.id);
      await saveMeta(meta);
    }
  } catch {}
  return new Response(JSON.stringify({ token: created.token, user: publicUser(created.user), isOwner: created.isOwner }), { status: 201, headers: { 'Content-Type': 'application/json', 'Set-Cookie': '', 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,POST,PUT,DELETE,OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, Authorization' } });
}
