import { updateUsersDoc, publicUser } from '@/lib/store';
import { verifyPassword, normalizeLogin, json, createSession } from '@/lib/auth';
export async function POST(req) {
  const { login, password } = await req.json().catch(() => ({}));
  if (!login || !password) return json({ error: 'Enter your email/phone and password' }, 400);
  const norm = normalizeLogin(login);
  // One CAS write: the login timestamp + session are saved together, so a
  // concurrent registration can never wipe out this login's session.
  let out = null;
  const res = await updateUsersDoc(async (db) => {
    const user = db.users.find(u => u.login === norm);
    if (!user || !verifyPassword(String(password), user.passwordHash)) { out = { bad: true }; return false; }
    if (user.blocked) { out = { blocked: true }; return false; }
    user.lastLoginAt = Date.now();
    db.logins.push({ userId: user.id, name: user.name, login: user.login, at: Date.now(), via: 'login' });
    if (db.logins.length > 500) db.logins = db.logins.slice(-500);
    const sess = await createSession(db, user.id);
    out = { token: sess.token, user };
    return true;
  });
  if (out && out.bad) return json({ error: 'Wrong email/phone or password' }, 401);
  if (out && out.blocked) return json({ error: 'This account is blocked. Contact the Owner.' }, 403);
  if (!res.ok || !out) return json({ error: 'Could not log in. Please try again.' }, 500);
  return json({ token: out.token, user: publicUser(out.user) });
}
