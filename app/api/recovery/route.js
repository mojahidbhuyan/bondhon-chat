// Password recovery - Owner-based (no email server exists, so no email is
// ever sent and no "email sent" message is shown anywhere).
// Flow: user sends a recovery request from the login page -> the request
// appears in the Owner's Management -> Owner resets the password and gets a
// new temporary password -> Owner tells the user that password (in person /
// by phone) -> user logs in with it and changes it in Settings.
import { loadUsers, saveUsers, publicUser, newId } from '@/lib/store';
import { json, requireAuth, normalizeLogin } from '@/lib/auth';

// Public: send a recovery request. Always returns ok, even when the
// email/phone is not registered, so nobody can probe which accounts exist.
export async function POST(req) {
  const { login } = await req.json().catch(() => ({}));
  const norm = normalizeLogin(login);
  if (!norm) return json({ error: 'Enter your email or phone number' }, 400);
  try {
    const db = await loadUsers();
    const u = db.users.find(x => x.login === norm);
    if (u) {
      db.recoveries = db.recoveries || [];
      const already = db.recoveries.find(r => r.userId === u.id && r.status === 'pending');
      if (!already) {
        db.recoveries.push({ id: newId('rec'), userId: u.id, name: u.name, login: u.login, createdAt: Date.now(), status: 'pending' });
        await saveUsers(db);
      }
    }
  } catch {}
  return json({ ok: true });
}

// Owner only: list pending recovery requests.
export async function GET(req) {
  const { error, user } = await requireAuth(req);
  if (error) return error;
  if (user.role !== 'owner') return json({ error: 'Only the Owner/Admin can see this' }, 403);
  const db = await loadUsers();
  const pending = (db.recoveries || []).filter(r => r.status === 'pending').sort((a, b) => b.createdAt - a.createdAt);
  return json({ recoveries: pending.map(r => ({ id: r.id, userId: r.userId, name: r.name, login: r.login, createdAt: r.createdAt })) });
}
