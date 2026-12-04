import { loadLatest, listCalls } from '@/lib/store';
import { json, requireAuth } from '@/lib/auth';

// Lightweight updates check for notifications + unread badges in other
// chats: returns the latest message of every chat this user is part of
// (from one small doc) and any incoming ringing call. Polled every ~10s.
export async function POST(req) {
  const { error, user } = await requireAuth(req);
  if (error) return error;
  const latest = await loadLatest();
  const out = [];
  for (const [cid, m] of Object.entries(latest.byChat || {})) {
    if (!m || !m.id) continue;
    if (cid !== 'group' && !cid.includes(user.id)) continue;
    out.push(m);
  }
  let call = null;
  try {
    const all = await listCalls();
    call = all.find(c => c && c.to === user.id && c.state === 'ringing' && Date.now() - (c.updatedAt || 0) < 120000) || null;
  } catch {}
  return json({ updates: out, call });
}
export async function GET(req) {
  return POST(new Request(req.url, { method: 'POST', headers: req.headers }));
}
