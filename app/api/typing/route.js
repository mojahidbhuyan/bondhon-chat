import { loadPresence, savePresence } from '@/lib/store';
import { json, requireAuth } from '@/lib/auth';
export async function POST(req) {
  const { error, user } = await requireAuth(req);
  if (error) return error;
  const { chatId, typing } = await req.json().catch(() => ({}));
  const presence = await loadPresence();
  const p = presence[user.id] || { at: Date.now() };
  p.at = Date.now(); p.name = user.name;
  if (typing) { p.typingChatId = chatId || 'group'; p.typingAt = Date.now(); }
  else { delete p.typingChatId; delete p.typingAt; }
  presence[user.id] = p;
  await savePresence(presence);
  return json({ ok: true });
}
