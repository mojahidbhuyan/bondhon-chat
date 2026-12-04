import { loadUsers, saveUsers, loadMeta, saveMeta, loadChat, saveChat, listChatIds, publicUser, groupMembers, findGroup } from '@/lib/store';
import { json, requireAuth, hashPassword } from '@/lib/auth';
import crypto from 'crypto';

function tempPassword() {
  const chars = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  const b = crypto.randomBytes(8);
  let out = '';
  for (let i = 0; i < 8; i++) out += chars[b[i] % chars.length];
  return out;
}

export async function GET(req) {
  const { error, user } = await requireAuth(req);
  if (error) return error;
  if (user.role !== 'owner') return json({ error: 'Only the Owner/Admin can see this' }, 403);
  const db = await loadUsers();
  const meta = await loadMeta();
  const ids = await listChatIds();
  let allMessages = [];
  for (const cid of ids) { const c = await loadChat(cid); allMessages.push(...c.messages); }
  allMessages.sort((a, b) => b.createdAt - a.createdAt);
  const recoveries = (db.recoveries || []).filter(r => r.status === 'pending').sort((a, b) => b.createdAt - a.createdAt);
  const allIds = db.users.map(u => u.id);
  const builtin = findGroup(meta, 'group');
  const groups = [
    ...(builtin && !builtin.deleted ? [{ id: 'group', chatId: 'group', name: meta.groupName, builtin: true, members: groupMembers(builtin, allIds), createdBy: null }] : []),
    ...((meta.groups || []).map(g => ({ ...g, builtin: false, members: groupMembers(g, allIds) }))),
  ];
  return json({ users: db.users.map(publicUser), logins: (db.logins || []).slice(-200).reverse(), groupName: meta.groupName, groups, messages: allMessages.slice(0, 200), totalMessages: allMessages.length, recoveries: recoveries.map(r => ({ id: r.id, userId: r.userId, name: r.name, login: r.login, createdAt: r.createdAt })) });
}

export async function POST(req) {
  const { error, user } = await requireAuth(req);
  if (error) return error;
  if (user.role !== 'owner') return json({ error: 'Only the Owner/Admin' }, 403);
  const body = await req.json().catch(() => ({}));
  const { action } = body;
  if (action === 'renameGroup') {
    const meta = await loadMeta();
    meta.groupName = String(body.groupName || '').trim().slice(0, 40) || meta.groupName;
    await saveMeta(meta);
    return json({ ok: true, groupName: meta.groupName });
  }
  if (action === 'block' || action === 'unblock' || action === 'remove') {
    const db = await loadUsers();
    const u = db.users.find(x => x.id === body.userId);
    if (!u) return json({ error: 'Member not found' }, 404);
    if (u.id === user.id) return json({ error: 'You cannot block or remove yourself' }, 400);
    if (action === 'block') u.blocked = true;
    if (action === 'unblock') u.blocked = false;
    if (action === 'remove') db.users = db.users.filter(x => x.id !== body.userId);
    db.sessions = db.sessions.filter(s => action === 'remove' ? s.userId !== body.userId : (action === 'block' ? s.userId !== body.userId : true));
    await saveUsers(db);
    return json({ ok: true });
  }
  if (action === 'resetPassword') {
    // Owner resets a member's password and gets a new temporary password
    // to tell the member. The member logs in with it and changes it in
    // Settings. All of that member's sessions are closed, so the old
    // password stops working everywhere at once.
    const db = await loadUsers();
    const u = db.users.find(x => x.id === body.userId);
    if (!u) return json({ error: 'Member not found' }, 404);
    const tmp = tempPassword();
    u.passwordHash = hashPassword(tmp);
    db.sessions = db.sessions.filter(s => s.userId !== u.id);
    db.recoveries = (db.recoveries || []).map(r => r.userId === u.id && r.status === 'pending' ? { ...r, status: 'done', resolvedAt: Date.now() } : r);
    await saveUsers(db);
    return json({ ok: true, tempPassword: tmp, name: u.name });
  }
  if (action === 'dismissRecovery') {
    const db = await loadUsers();
    db.recoveries = (db.recoveries || []).map(r => r.id === body.recoveryId ? { ...r, status: 'done', resolvedAt: Date.now() } : r);
    await saveUsers(db);
    return json({ ok: true });
  }
  if (action === 'deleteMessage') {
    const chat = await loadChat(body.chatId || 'group');
    const m = chat.messages.find(x => x.id === body.messageId);
    if (!m) return json({ error: 'Message not found' }, 404);
    m.deleted = true; m.text = '';
    await saveChat(body.chatId || 'group', chat);
    return json({ ok: true });
  }
  return json({ error: 'Unknown action' }, 400);
}
