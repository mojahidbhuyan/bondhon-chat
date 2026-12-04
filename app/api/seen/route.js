import { updateChatDoc } from '@/lib/store';
import { json, requireAuth } from '@/lib/auth';
export async function POST(req) {
  const { error, user } = await requireAuth(req);
  if (error) return error;
  const { chatId } = await req.json().catch(() => ({}));
  const cid = chatId || 'group';
  // CAS marking: a seen-mark can never overwrite a message saved after
  // this request loaded the chat document.
  const res = await updateChatDoc(cid, (chat) => {
    let changed = false;
    for (const m of chat.messages) {
      if (m.senderId !== user.id && !m.deleted && !(m.seenBy || {})[user.id]) {
        m.seenBy = { ...(m.seenBy || {}), [user.id]: true };
        m.seenAt = { ...(m.seenAt || {}), [user.id]: Date.now() };
        changed = true;
      }
    }
    return changed;
  });
  return json({ ok: true, changed: !!(res.ok && res.changed) });
}
