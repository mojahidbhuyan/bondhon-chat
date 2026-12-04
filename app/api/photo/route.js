import { loadUsers, saveUsers, publicUser, putMedia, getMedia, delMedia } from '@/lib/store';
import { json, requireAuth, getAuthUser } from '@/lib/auth';

// Profile photos: stored in the Neon `docs` table as
// fc-photo-<userId> = {contentType, base64}.
// Served through GET /api/photo?id=<userId>&t=<session token> so an <img>
// tag can load it (img tags cannot send an Authorization header).
export async function POST(req) {
  const { error, user } = await requireAuth(req);
  if (error) return error;
  const body = await req.json().catch(() => ({}));
  const db = await loadUsers();
  const u = db.users.find(x => x.id === user.id);
  if (!u) return json({ error: 'Account not found' }, 404);
  if (body.remove) {
    await delMedia('fc-photo-' + user.id);
    u.photo = false;
    await saveUsers(db);
    return json({ user: publicUser(u) });
  }
  const photo = body.photo;
  if (!photo || typeof photo !== 'string' || photo.length > 1200000) return json({ error: 'Photo is too large (max about 800 KB)' }, 400);
  const m = photo.match(/^data:image\/(jpe?g|png|webp);base64,(.+)$/i);
  if (!m) return json({ error: 'Please choose a JPG or PNG photo' }, 400);
  const buf = Buffer.from(m[2], 'base64');
  if (!buf.length || buf.length > 900000) return json({ error: 'Photo is too large (max about 800 KB)' }, 400);
  try {
    await putMedia('fc-photo-' + user.id, 'image/jpeg', m[2]);
  } catch {
    return json({ error: 'Could not save the photo' }, 500);
  }
  u.photo = true;
  await saveUsers(db);
  return json({ user: publicUser(u) });
}

export async function GET(req) {
  const { searchParams } = new URL(req.url);
  const id = searchParams.get('id') || '';
  const t = searchParams.get('t') || '';
  if (!id || !t) return json({ error: 'Photo not found' }, 404);
  // Validate the session token from the query string (same token as Bearer).
  const fakeReq = new Request(req.url, { headers: { authorization: 'Bearer ' + t } });
  const authed = await getAuthUser(fakeReq);
  if (!authed) return json({ error: 'Please log in' }, 401);
  const media = await getMedia('fc-photo-' + id);
  if (!media) return json({ error: 'Photo not found' }, 404);
  const buf = Buffer.from(media.base64, 'base64');
  return new Response(buf, { status: 200, headers: { 'Content-Type': media.contentType || 'image/jpeg', 'Cache-Control': 'private, max-age=86400' } });
}
