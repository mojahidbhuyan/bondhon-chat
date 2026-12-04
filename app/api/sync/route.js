import { loadUsers, loadMeta, saveMeta, loadPresence, savePresence, loadChatRaw, updateChatDoc, publicUser, storeMode, loadCall, listCalls, findGroup, isGroupMember, dmHideTs } from '@/lib/store';
import { json, requireAuth } from '@/lib/auth';

// Main polling endpoint. Loads run in parallel (was 8 sequential Neon
// round trips) and the presence save is fire-and-forget, so a warm sync
// is one round trip instead of eight. No message is ever deleted here;
// delivered ticks are written with CAS, so a slow poll can never
// overwrite a message saved after it loaded the chat document.
export async function POST(req) {
  const { error, user } = await requireAuth(req);
  if (error) return error;
  const { chatId, withUsers } = await req.json().catch(() => ({}));
  const cid = chatId || 'group';
  const pair = cid.startsWith('dm-') ? cid.slice(3) : null;
  const [presence, raw, meta, usersDb, dmCall] = await Promise.all([
    loadPresence(),
    loadChatRaw(cid),
    loadMeta(),
    withUsers ? loadUsers() : Promise.resolve(null),
    pair ? loadCall(pair) : Promise.resolve(null),
  ]);
  const chat = raw.data || { messages: [] };
  // v1.9: a DM I deleted shows only what arrived after the delete, to
  // me only. The other person's copy is untouched.
  const hideTs = pair ? await dmHideTs(user.id, cid) : 0;
  const visibleMsgs = hideTs ? chat.messages.filter(m => m.createdAt > hideTs) : chat.messages;
  // Group deleted, or the user was removed from it: the phone is told
  // plainly (deleted / notMember) so it can leave the chat instead of
  // staring at a stale, empty screen. No delivered ticks are written
  // for a chat the user can no longer see.
  let groupGone = null;
  if (!pair) {
    const g = findGroup(meta, cid);
    if (!g || g.deleted) groupGone = 'deleted';
    else {
      const dbForMembers = usersDb || await loadUsers();
      if (!isGroupMember(g, user.id, dbForMembers.users.map(u => u.id))) groupGone = 'notMember';
    }
  }
  // Presence heartbeat: fire-and-forget, the reply must not wait for it.
  presence[user.id] = { ...(presence[user.id] || {}), at: Date.now() };
  savePresence(presence).catch(() => {});
  if (groupGone) {
    return json({ user: { id: user.id, name: user.name, role: user.role }, storeMode, groupName: meta.groupName, messages: [], total: 0, presence, typing: {}, deleted: groupGone === 'deleted', notMember: groupGone === 'notMember' });
  }
  // Delivered ticks via CAS (best-effort, runs alongside the reply).
  const needsMark = visibleMsgs.some(m => m.senderId !== user.id && !m.deleted && !(m.deliveredTo || []).includes(user.id));
  if (needsMark) {
    updateChatDoc(cid, (c) => {
      let ch = false;
      for (const m of c.messages) {
        if (m.senderId !== user.id && !m.deleted && !(m.deliveredTo || []).includes(user.id)) {
          m.deliveredTo = [...(m.deliveredTo || []), user.id]; ch = true;
        }
      }
      return ch;
    }, raw).catch(() => {});
  }
  // v1.2 is English-only and renamed to Bondhon Chat: migrate old group names once.
  if (meta.groupName === 'মোজাহিদ পরিবার' || meta.groupName === 'Mojahid Family' || meta.groupName === 'Bondhon Family') { meta.groupName = 'Bondhon Group'; saveMeta(meta).catch(() => {}); }
  const out = { user: { id: user.id, name: user.name, role: user.role }, storeMode, groupName: meta.groupName, messages: visibleMsgs.slice(-200), total: visibleMsgs.length, presence, typing: {} };
  for (const [uid, p] of Object.entries(presence)) {
    if (uid !== user.id && p.typingChatId === cid && Date.now() - (p.typingAt || 0) < 6000) out.typing[uid] = p;
  }
  if (usersDb) out.users = usersDb.users.map(publicUser);
  // 1-to-1 call signaling for the open DM chat (voice/video, WebRTC).
  if (dmCall && (dmCall.state === 'ringing' || dmCall.state === 'answered' || (Date.now() - (dmCall.updatedAt || 0) < 15000 && (dmCall.state === 'ended' || dmCall.state === 'rejected')))) {
    out.call = dmCall;
  }
  // Incoming call to me while I am looking at another chat: still ring.
  // 120s window: slow networks / throttled timers on the receiver's
  // phone still get the call before the caller gives up.
  if (!out.call) {
    try {
      const all = await listCalls();
      const inc = all.find(c => c && c.to === user.id && c.state === 'ringing' && Date.now() - (c.updatedAt || 0) < 120000);
      if (inc) out.call = inc;
    } catch {}
  }
  return json(out);
}
export async function GET(req) {
  const { searchParams } = new URL(req.url);
  return POST(new Request(req.url, { method: 'POST', headers: req.headers, body: JSON.stringify({ chatId: searchParams.get('chatId') || 'group', withUsers: true }) }));
}
