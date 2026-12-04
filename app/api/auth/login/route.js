import { loadUsersRaw, saveUsersCAS, publicUser, emptyUsers } from '@/lib/store';
import { verifyPassword, normalizeLogin, json, createSession } from '@/lib/auth';

// v1.7 fast login: the old route ran the generic CAS update loop, which
// re-ran scrypt on every retry and paid a CREATE TABLE round trip before
// every read on a cold function. On a phone whose first connection is
// already slow, that pushed a cold login past the client's 15s timeout.
// Now: load once, verify the password exactly once, then CAS-save the
// session. A CAS conflict only reloads and re-applies the same (already
// verified) mutation - no second password check, no extra scrypt.
export async function POST(req) {
  const { login, password } = await req.json().catch(() => ({}));
  if (!login || !password) return json({ error: 'Enter your email/phone and password' }, 400);
  const norm = normalizeLogin(login);
  let raw = await loadUsersRaw();
  let db = (raw.data === null || raw.data === undefined) ? emptyUsers() : raw.data;
  const user = db.users.find(u => u.login === norm);
  if (!user || !verifyPassword(String(password), user.passwordHash)) return json({ error: 'Wrong email/phone or password' }, 401);
  if (user.blocked) return json({ error: 'This account is blocked. Contact the Owner.' }, 403);
  for (let attempt = 0; attempt < 3; attempt++) {
    const next = JSON.parse(JSON.stringify(db));
    const u = next.users.find(x => x.id === user.id);
    if (!u) return json({ error: 'Could not log in. Please try again.' }, 500);
    u.lastLoginAt = Date.now();
    next.logins.push({ userId: user.id, name: user.name, login: user.login, at: Date.now(), via: 'login' });
    if (next.logins.length > 500) next.logins = next.logins.slice(-500);
    const sess = await createSession(next, user.id);
    if (await saveUsersCAS(next, raw.text)) return json({ token: sess.token, user: publicUser(u) });
    raw = await loadUsersRaw();
    db = (raw.data === null || raw.data === undefined) ? emptyUsers() : raw.data;
  }
  return json({ error: 'Could not log in. Please try again.' }, 500);
}
