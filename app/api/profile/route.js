import { loadUsers, saveUsers, publicUser } from '@/lib/store';
import { json, requireAuth } from '@/lib/auth';
export async function POST(req) {
  const { error, user } = await requireAuth(req);
  if (error) return error;
  const { name, phone } = await req.json().catch(() => ({}));
  const db = await loadUsers();
  const u = db.users.find(x => x.id === user.id);
  if (!u) return json({ error: 'Account not found' }, 404);
  if (name !== undefined) {
    const n = String(name || '').trim().slice(0, 40);
    if (!n) return json({ error: 'Enter your name' }, 400);
    u.name = n;
  }
  if (phone !== undefined) {
    const p = String(phone || '').trim().replace(/[\s-]/g, '');
    if (p && !/^\+?[0-9]{6,15}$/.test(p)) return json({ error: 'Enter a valid phone number' }, 400);
    u.phone = p;
  }
  await saveUsers(db);
  return json({ user: publicUser(u) });
}
