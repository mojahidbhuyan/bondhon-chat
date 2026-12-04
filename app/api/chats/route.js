import { loadUsers, loadMeta, loadChat, loadPresence, groupMembers, findGroup } from '@/lib/store';
import { json, requireAuth } from '@/lib/auth';

// Chat list for the home screen: every group the user is a member of
// (the built-in Bondhon Group plus any group a member created) and every
// 1-to-1 chat, each with its last message and unread count. One parallel
// load - no per-chat requests. A deleted group, or a group the user was
// removed from, never appears here.
export async function GET(req) {
  const { error, user } = await requireAuth(req);
  if (error) return error;
  const [meta, db, presence] = await Promise.all([loadMeta(), loadUsers(), loadPresence()]);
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
  function summary(chat) {
    const msgs = (chat.messages || []).filter(m => !m.deleted);
    const last = msgs[msgs.length - 1] || null;
    const unread = msgs.filter(m => m.senderId !== user.id && !(m.seenBy || {})[user.id]).length;
    return {
      lastMessage: last ? { senderName: last.senderName, text: last.kind === 'voice' ? 'Voice message' : (last.text || ''), kind: last.kind || 'text', duration: last.duration || 0, createdAt: last.createdAt } : null,
      unread,
    };
  }
  const groups = groupsMeta.map((g, i) => ({ id: g.id, chatId: g.chatId, name: g.name, builtin: g.builtin, members: g.members, ...summary(chats[i]) }));
  const dms = others.map((u, j) => ({
    userId: u.id, chatId: chatIds[groupsMeta.length + j], name: u.name, color: u.color || '#229ED9',
    online: isOnline(u.id), ...summary(chats[groupsMeta.length + j]),
  }));
  return json({ groups, dms, groupName: meta.groupName || 'Bondhon Group' });
}
