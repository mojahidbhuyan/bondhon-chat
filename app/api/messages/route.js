import { updateChatDoc, loadChat, newId, noteLatest, loadMeta, loadUsers, findGroup, isGroupMember, dmHideTs, unhideDmForUser } from '@/lib/store';
import { json, requireAuth } from '@/lib/auth';
import { notifyUsers } from '@/lib/push';

// Only a group's members may read or write in it; a deleted group is
// gone for everyone. DMs are unchanged.
async function groupGuard(cid, user) {
  if (cid.startsWith('dm-')) return null;
  const [meta, db] = await Promise.all([loadMeta(), loadUsers()]);
  const g = findGroup(meta, cid);
  if (!g || g.deleted) return json({ error: 'Group not found' }, 404);
  if (!isGroupMember(g, user.id, db.users.map(u => u.id))) return json({ error: 'You are not a member of this group' }, 403);
  return null;
}

export async function POST(req) {
  const { error, user } = await requireAuth(req);
  if (error) return error;
  const { chatId, text } = await req.json().catch(() => ({}));
  const t = String(text || '').trim();
  if (!t) return json({ error: 'Write a message' }, 400);
  if (t.length > 2000) return json({ error: 'Message is too long' }, 400);
  const cid = chatId || 'group';
  const guard = await groupGuard(cid, user);
  if (guard) return guard;
  const msg = { id: newId('m'), chatId: cid, senderId: user.id, senderName: user.name, text: t.slice(0, 2000), createdAt: Date.now(), deleted: false, deliveredTo: [], seenBy: {}, seenAt: {} };
  // CAS append: the message lands exactly once, even if another phone
  // saves the same chat at the same moment. No fake success - if the
  // write does not land, the phone is told to try again.
  const res = await updateChatDoc(cid, (chat) => { chat.messages.push(msg); return true; });
  if (!res.ok) return json({ error: 'Could not send. Please try again.' }, 500);
  // v1.9: sending in a DM I deleted re-opens the chat for me.
  if (cid.startsWith('dm-')) { try { await unhideDmForUser(user.id, cid); } catch {} }
  noteLatest(msg);
  await notifyUsers({ chatId: cid, fromUserId: user.id, title: user.name, body: msg.text, kind: 'text', messageId: msg.id });
  return json({ message: msg }, 201);
}

export async function GET(req) {
  const { error, user } = await requireAuth(req);
  if (error) return error;
  const { searchParams } = new URL(req.url);
  const cid = searchParams.get('chatId') || 'group';
  const guard = await groupGuard(cid, user);
  if (guard) return guard;
  const before = Number(searchParams.get('before') || 0);
  const limit = Math.min(100, Number(searchParams.get('limit') || 50));
  const chat = await loadChat(cid);
  // v1.9: messages up to the moment I deleted this DM stay hidden from
  // me only; anything newer (or a chat I never deleted) shows as usual.
  const hideTs = cid.startsWith('dm-') ? await dmHideTs(user.id, cid) : 0;
  let list = chat.messages.filter(m => !hideTs || m.createdAt > hideTs);
  if (before) list = list.filter(m => m.createdAt < before);
  return json({ messages: list.slice(-limit), total: list.length });
}

export async function DELETE(req) {
  const { error, user } = await requireAuth(req);
  if (error) return error;
  const { searchParams } = new URL(req.url);
  const cid = searchParams.get('chatId') || 'group';
  const id = searchParams.get('id');
  const guard = await groupGuard(cid, user);
  if (guard) return guard;
  const res = await updateChatDoc(cid, (chat) => {
    const m = chat.messages.find(x => x.id === id);
    if (!m) return false;
    if (m.senderId !== user.id && user.role !== 'owner') return false;
    m.deleted = true; m.text = '';
    return true;
  });
  if (!res.ok) return json({ error: 'Could not delete. Please try again.' }, 500);
  return json({ ok: true });
}
