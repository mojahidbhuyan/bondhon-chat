import { loadUsers, saveUsers, publicUser } from '@/lib/store';
import { json, requireAuth, verifyPassword, hashPassword } from '@/lib/auth';

export async function POST(req) {
  const { error, user } = await requireAuth(req);
  if (error) return error;
  const { current, next } = await req.json().catch(() => ({}));
  if (!current || !next) return json({ error: 'Enter your current and new password' }, 400);
  if (String(next).length < 4) return json({ error: 'New password must be at least 4 characters' }, 400);
  const db = await loadUsers();
  const u = db.users.find(x => x.id === user.id);
  if (!u) return json({ error: 'Account not found' }, 404);
  if (!verifyPassword(String(current), u.passwordHash)) return json({ error: 'Current password is wrong' }, 401);
  u.passwordHash = hashPassword(String(next));
  await saveUsers(db);
  return json({ ok: true, user: publicUser(u) });
}
