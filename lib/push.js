// Push notifications via Firebase Cloud Messaging (HTTP v1 API).
// Server side only - no new dependency: the JWT is signed by hand with
// node:crypto (RS256) and exchanged for an OAuth access token.
// The service account JSON goes in the Vercel env var FCM_SERVICE_ACCOUNT
// (the whole JSON, one line). Until it is set, every function here is a
// harmless no-op: messages and calls keep working, only closed-app push
// waits for the Firebase project to be connected.
import crypto from 'node:crypto';
import { loadDoc, saveDoc, loadUsers, loadMeta, findGroup, isGroupMember } from './store';

const PUSH_DOC = 'fc-push'; // { tokens: { userId: [token, ...] }, updatedAt }
let cachedToken = null;

function serviceAccount() {
  try { return JSON.parse(process.env.FCM_SERVICE_ACCOUNT || ''); } catch { return null; }
}

function b64url(input) {
  return Buffer.from(input).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function accessToken(sa) {
  if (cachedToken && cachedToken.exp > Date.now() + 60000) return cachedToken.token;
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = b64url(JSON.stringify({
    iss: sa.client_email,
    scope: 'https://www.googleapis.com/auth/firebase.messaging',
    aud: 'https://oauth2.googleapis.com/token',
    exp: now + 3600,
    iat: now,
  }));
  const unsigned = header + '.' + claim;
  const sig = crypto.sign('RSA-SHA256', Buffer.from(unsigned), sa.private_key).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer&assertion=' + unsigned + '.' + sig,
  });
  const j = await res.json().catch(() => ({}));
  if (!j.access_token) throw new Error('FCM token exchange failed');
  cachedToken = { token: j.access_token, exp: Date.now() + (j.expires_in || 3600) * 1000 };
  return cachedToken.token;
}

async function sendToTokens(sa, tokens, payload) {
  const access = await accessToken(sa);
  const url = 'https://fcm.googleapis.com/v1/projects/' + sa.project_id + '/messages:send';
  const results = await Promise.allSettled(tokens.map(async (t) => {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + access },
      body: JSON.stringify({ message: { token: t, ...payload } }),
    });
    if (!res.ok) {
      const j = await res.json().catch(() => ({}));
      if (j.error && (j.error.status === 'NOT_FOUND' || j.error.status === 'INVALID_ARGUMENT')) return { invalid: t };
      return { failed: t };
    }
    return { ok: t };
  }));
  const invalid = [];
  for (const r of results) if (r.status === 'fulfilled' && r.value && r.value.invalid) invalid.push(r.value.invalid);
  return invalid;
}

export async function registerPushToken(userId, token) {
  if (!token || typeof token !== 'string' || token.length < 20) return false;
  const doc = await loadDoc(PUSH_DOC, { tokens: {} });
  const list = doc.tokens[userId] || [];
  if (!list.includes(token)) {
    doc.tokens[userId] = [...list.slice(-2), token];
    doc.updatedAt = Date.now();
    await saveDoc(PUSH_DOC, doc);
  }
  return true;
}

export async function removePushToken(userId, token) {
  const doc = await loadDoc(PUSH_DOC, { tokens: {} });
  const list = (doc.tokens[userId] || []).filter(t => t !== token);
  if (list.length) doc.tokens[userId] = list; else delete doc.tokens[userId];
  await saveDoc(PUSH_DOC, doc);
}

// Fire-and-forget: never blocks a message or a call on FCM.
export async function sendPush(opts) {
  const sa = serviceAccount();
  if (!sa) return;
  try {
    const doc = await loadDoc(PUSH_DOC, { tokens: {} });
    const tokens = [];
    for (const uid of opts.userIds || []) for (const t of doc.tokens[uid] || []) tokens.push(t);
    if (!tokens.length) return;
    const isCall = opts.kind === 'call';
    const invalid = await sendToTokens(sa, tokens, {
      data: {
        type: isCall ? 'call' : 'message',
        chatId: opts.chatId || 'group',
        kind: opts.kind || 'text',
        messageId: opts.messageId || '',
        callId: opts.callId || '',
        fromName: opts.title || 'Bondhon Chat',
        body: opts.body || '',
      },
      notification: { title: isCall ? 'Incoming ' + (opts.callKind || 'voice') + ' call' : 'Bondhon Chat - ' + (opts.title || ''), body: opts.body || '' },
      android: { priority: isCall ? 'high' : 'normal', notification: { sound: 'default', channelId: isCall ? 'bondhon_calls' : 'bondhon_messages' } },
    });
    if (invalid.length) {
      const fresh = await loadDoc(PUSH_DOC, { tokens: {} });
      for (const uid of opts.userIds || []) fresh.tokens[uid] = (fresh.tokens[uid] || []).filter(t => !invalid.includes(t));
      await saveDoc(PUSH_DOC, fresh);
    }
  } catch (e) { /* push must never break messages/calls */ }
}

// Who should be notified about a new message/voice in a chat?
// - 1-to-1 chat: only the other participant (never the whole app).
// - Group chat: only the group's members (a removed member gets nothing).
// - Anything else: everyone except the sender (fallback, should not happen).
export async function notifyUsers(opts) {
  try {
    const db = await loadUsers();
    const allIds = db.users.map(u => u.id);
    let ids = db.users.filter(u => u.id !== opts.fromUserId && !u.blocked).map(u => u.id);
    if (opts.chatId && opts.chatId.startsWith('dm-')) {
      const other = opts.chatId.slice(3).split('-').find(id => id !== opts.fromUserId);
      ids = other ? ids.filter(id => id === other) : [];
    } else if (opts.chatId) {
      const meta = await loadMeta();
      const g = findGroup(meta, opts.chatId);
      if (!g || g.deleted) return;
      ids = ids.filter(id => isGroupMember(g, id, allIds));
    }
    if (!ids.length) return;
    await sendPush({ ...opts, userIds: ids });
  } catch {}
}
