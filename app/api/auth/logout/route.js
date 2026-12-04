import { loadUsers, saveUsers } from '@/lib/store';
import { json, getAuthUser } from '@/lib/auth';
export async function POST(req) {
  const u = await getAuthUser(req);
  if (u) { const db = u._db; db.sessions = db.sessions.filter(s => s.token !== u._token); await saveUsers(db); }
  return json({ ok: true });
}
