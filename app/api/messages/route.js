import { updateChatDoc, loadChat, newId, noteLatest } from '@/lib/store';
import { json, requireAuth } from '@/lib/auth';
import { notifyUsers } from '@/lib/push';

export async function POST(req) {
  const { error, user } = await requireAuth(req);
  if (error) return error;
  const { chatId, text } = await req.json().catch(() => ({}));
  const t = String(text || '').trim();
  if (!t) return json({ error: 'Write a message' }, 400);
  if (t.length > 2000) return json({ error: 'Message is too long' }, 400);
  const cid = chatId || 'group';
  const msg = { id: newId('m'), chatId: cid, senderId: user.id, senderName: user.name, text: t.slice(0, 2000), createdAt: Date.now(), deleted: false, deliveredTo: [], seenBy: {}, seenAt: {} };
  // CAS append: the message lands exactly once, even if another phone
  // saves the same chat at the same moment. No fake success - if the
  // write does not land, the phone is told to try again.
  const res = await updateChatDoc(cid, (chat) => { chat.messages.push(msg); return true; });
  if (!res.ok) return json({ error: 'Could not send. Please try again.' }, 500);
  noteLatest(msg);
  await notifyUsers({ chatId: cid, fromUserId: user.id, title: user.name, body: msg.text, kind: 'text', messageId: msg.id });
  return json({ message: msg }, 201);
}

export async function GET(req) {
  const { error, user } = await requireAuth(req);
  if (error) return error;
  const { searchParams } = new URL(req.url);
  const cid = searchParams.get('chatId') || 'group';
  const before = Number(searchParams.get('before') || 0);
  const limit = Math.min(100, Number(searchParams.get('limit') || 50));
  const chat = await loadChat(cid);
  let list = chat.messages;
  if (before) list = list.filter(m => m.createdAt < before);
  return json({ messages: list.slice(-limit), total: chat.messages.length });
}

export async function DELETE(req) {
  const { error, user } = await requireAuth(req);
  if (error) return error;
  const { searchParams } = new URL(req.url);
  const cid = searchParams.get('chatId') || 'group';
  const id = searchParams.get('id');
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
