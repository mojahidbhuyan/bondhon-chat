import { json, requireAuth } from '@/lib/auth';
import { storeMode } from '@/lib/store';
export async function GET(req) {
  const { error, user } = await requireAuth(req);
  if (error) return error;
  const { _db, _token, ...pub } = user;
  return json({ user: pub, storeMode });
}
