import { loadUsers, loadMeta, loadChat, loadPresence, groupMembers, findGroup, loadDmHides, hideDmForUser } from '@/lib/store';
import { json, requireAuth } from '@/lib/auth';

// Chat list for the home screen: every group the user is a member of
// (the built-in Bondhon Group plus any group a member created) and every
// 1-to-1 chat, each with its last message and unread count. One parallel
// load - no per-chat requests. A deleted group, or a group the user was
// removed from, never appears here.
// v1.9: a personal chat the user deleted (Delete Chat) is hidden from
// their list until a new message, voice message or call arrives in it -
// the other person's copy is never touched.
export async function GET(req) {
  const { error, user } = await requireAuth(req);
  if (error) return error;
  const [meta, db, presence, hides] = await Promise.all([loadMeta(), loadUsers(), loadPresence(), loadDmHides()]);
  const myHides = (hides.byUser && hides.byUser[user.id]) || {};
  const allIds = db.users.map(u => u.id);
  const builtin = findGroup(meta, 'group');
  const groupsMeta = [
    ...(builtin && !builtin.deleted ? [{ ...builtin, members: groupMembers(builtin, allIds) }] : []),
    ...((meta.groups || []).map(g => ({ ...g, builtin: false, members: groupMembers(g, allIds) }))),
  ].filter(g => g.members.includes(user.id));
  const others = db.users.filter(u => u.id !== user.id && !u.blocked);
  const chatIds = [...groupsMeta.map(g => g.chatId), ...others.map(u => 'dm-' + [user.id, u.id].sort().join('-'))];
  const chats = await Promise.all(chatIds.map(id => loadChat(id)));
  const isOnline = (uid) => { const p = presence[uid]; return !!(p && (Date.now() - p.at < 30000)); };
  function summary(chat, hideTs) {
    const msgs = (chat.messages || []).filter(m => !m.deleted && (!hideTs || m.createdAt > hideTs));
    const last = msgs[msgs.length - 1] || null;
    const unread = msgs.filter(m => m.senderId !== user.id && !(m.seenBy || {})[user.id]).length;
    return {
      lastMessage: last ? { senderName: last.senderName, text: last.kind === 'voice' ? 'Voice message' : (last.text || ''), kind: last.kind || 'text', duration: last.duration || 0, createdAt: last.createdAt } : null,
      unread,
    };
  }
  const groups = groupsMeta.map((g, i) => ({ id: g.id, chatId: g.chatId, name: g.name, builtin: g.builtin, members: g.members, ...summary(chats[i], 0) }));
  const dms = [];
  const deletedDms = [];
  others.forEach((u, j) => {
    const chatId = chatIds[groupsMeta.length + j];
    const hideTs = myHides[chatId] || 0;
    const s = summary(chats[groupsMeta.length + j], hideTs);
    // Hidden only while nothing new arrived after the delete.
    if (hideTs && !s.lastMessage) { deletedDms.push(chatId); return; }
    dms.push({
      userId: u.id, chatId, name: u.name, color: u.color || '#229ED9',
      online: isOnline(u.id), ...s,
    });
  });
  return json({ groups, dms, deletedDms, groupName: meta.groupName || 'Bondhon Group' });
}

// v1.9 - Delete Chat (personal chat only, for me only): records the
// moment this user deleted the DM. The shared chat document, the other
// person's history, voice audio and call logs are never touched.
export async function DELETE(req) {
  const { error, user } = await requireAuth(req);
  if (error) return error;
  const { searchParams } = new URL(req.url);
  const chatId = String(searchParams.get('chatId') || '');
  if (!chatId.startsWith('dm-')) return json({ error: 'Only personal chats can be deleted here' }, 400);
  const db = await loadUsers();
  const ids = chatId.slice(3).split('-');
  if (ids.length !== 2 || !ids.includes(user.id)) return json({ error: 'Chat not found' }, 404);
  const otherId = ids.find(id => id !== user.id);
  if (!db.users.some(u => u.id === otherId && !u.blocked)) return json({ error: 'Chat not found' }, 404);
  const res = await hideDmForUser(user.id, chatId);
  if (!res.ok) return json({ error: 'Could not delete the chat. Please try again.' }, 500);
  return json({ ok: true });
}
