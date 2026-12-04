// Bondhon Chat shared store.
// Primary: Neon Postgres (free plan, store bondhon-chat-db) - one generic
// key-value table `docs`, one row per document. Vercel Blob is GONE:
// every Blob store on team bhuyan1 is `limits-exceeded-suspended` and new
// Blob stores cannot be created (usage threshold reached), so all Blob
// reads/writes fail with "This store has been suspended".
// Chat history is PERMANENT: no TTL, no expiry, no auto-delete anywhere.
// Messages disappear only when their owner or the Owner/Admin deletes them.
import { neon } from '@neondatabase/serverless';

const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
export const storeMode = url ? 'neon' : 'memory';
const sql = url ? neon(url) : null;

let tableReady = null;
async function ensureTable() {
  if (!sql) return;
  if (!tableReady) {
    tableReady = sql`CREATE TABLE IF NOT EXISTS docs (key TEXT PRIMARY KEY, data TEXT NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT now())`.catch((e) => { tableReady = null; throw e; });
  }
  return tableReady;
}

export async function loadDoc(key, empty) {
  const { data } = await loadDocRaw(key);
  return data === null || data === undefined ? empty : data;
}

// Raw load: returns the exact stored JSON text plus the parsed value.
// The text is what CAS updates compare against, so two phones writing
// the same document at once can never silently overwrite each other.
async function loadDocRaw(key) {
  if (!sql) {
    const v = mem[key];
    return v === undefined ? { text: null, data: null } : { text: JSON.stringify(v), data: JSON.parse(JSON.stringify(v)) };
  }
  // v1.7: read first, create the table only if it is really missing.
  // The old code ran CREATE TABLE IF NOT EXISTS before every read on a
  // cold function instance - one extra sequential Neon round trip on a
  // database that may still be waking from sleep. A cold login paid for
  // DDL before it could even read the users doc.
  let rows;
  try {
    rows = await sql`SELECT data FROM docs WHERE key = ${key}`;
  } catch (e) {
    if (/does not exist/i.test(String((e && e.message) || ''))) {
      await ensureTable();
      rows = await sql`SELECT data FROM docs WHERE key = ${key}`;
    } else throw e;
  }
  if (!rows.length) return { text: null, data: null };
  try { return { text: rows[0].data, data: JSON.parse(rows[0].data) }; } catch { return { text: rows[0].data, data: null }; }
}

// Raw users-doc access for the fast login path (v1.7): load once, verify
// once, then CAS-save the session. Retries re-apply the same mutation
// without running scrypt again.
export const loadUsersRaw = () => loadDocRaw('fc-users');
export const saveUsersCAS = (doc, expectedText) => saveDocCAS('fc-users', doc, expectedText);

export async function deleteDoc(key) {
  if (!sql) { delete mem[key]; return; }
  await ensureTable();
  await sql`DELETE FROM docs WHERE key = ${key}`;
}

export async function saveDoc(key, data) {
  if (!sql) { mem[key] = JSON.parse(JSON.stringify(data)); return; }
  await ensureTable();
  const text = JSON.stringify(data);
  await sql`INSERT INTO docs (key, data, updated_at) VALUES (${key}, ${text}, now()) ON CONFLICT (key) DO UPDATE SET data = EXCLUDED.data, updated_at = now()`;
}

// Compare-and-swap save: writes only if the document still holds
// exactly the text we loaded. Returns true when the write landed,
// false when another writer changed the document first (caller retries).
// This is what makes chat history permanent: a slow sync/poll can never
// overwrite a message that was saved after it loaded the document.
async function saveDocCAS(key, data, expectedText) {
  if (!sql) { mem[key] = JSON.parse(JSON.stringify(data)); return true; }
  await ensureTable();
  const text = JSON.stringify(data);
  const rows = await sql`INSERT INTO docs (key, data, updated_at) VALUES (${key}, ${text}, now()) ON CONFLICT (key) DO UPDATE SET data = EXCLUDED.data, updated_at = now() WHERE docs.data = ${expectedText} RETURNING key`;
  return rows.length === 1;
}

// Generic CAS update: load, mutate with fn(doc) (return true when the
// document changed), save only if nothing else changed it meanwhile.
// Retries up to 5 times. Returns { ok, doc }.
export async function updateDoc(key, empty, fn, preload) {
  for (let attempt = 0; attempt < 5; attempt++) {
    const raw = preload && attempt === 0 ? preload : await loadDocRaw(key);
    const doc = raw.data === null || raw.data === undefined ? (typeof empty === 'function' ? empty() : JSON.parse(JSON.stringify(empty))) : raw.data;
    let changed = false;
    try { changed = await fn(doc); } catch (e) { return { ok: false, doc, error: e }; }
    if (!changed) return { ok: true, doc, changed: false };
    if (await saveDocCAS(key, doc, raw.text)) return { ok: true, doc, changed: true };
  }
  return { ok: false, doc: null };
}

export const updateChatDoc = (chatId, fn, preload) => updateDoc('fc-chat-' + chatId, emptyChat, fn, preload);
export const updateUsersDoc = (fn, preload) => updateDoc('fc-users', emptyUsers, fn, preload);
export const loadChatRaw = (chatId) => loadDocRaw('fc-chat-' + chatId);

async function listKeys(prefix) {
  if (!sql) return Object.keys(mem).filter((k) => k.startsWith(prefix));
  await ensureTable();
  const rows = await sql`SELECT key FROM docs WHERE key LIKE ${prefix + '%'}`;
  return rows.map((r) => r.key);
}

// Cheapest possible DB touch - wakes Neon free tier from sleep without
// creating tables or reading any document. Used by /api/ping, which the
// app calls when the login screen opens so the DB is warm by the time
// the user taps Create Account / Log In.
export async function pingDb() {
  if (!sql) return true;
  await sql`SELECT 1`;
  return true;
}

// Binary media (profile photos, voice messages) live in the same table as
// {contentType, base64} JSON so no Blob dependency remains anywhere.
export async function putMedia(key, contentType, base64) {
  await saveDoc(key, { contentType, base64 });
}
export async function getMedia(key) {
  const d = await loadDoc(key, null);
  if (!d || !d.base64) return null;
  return d;
}
export async function delMedia(key) {
  if (!sql) { delete mem[key]; return; }
  await ensureTable();
  await sql`DELETE FROM docs WHERE key = ${key}`;
}

let mem = {};
if (!globalThis.__fcMem) globalThis.__fcMem = {};
mem = globalThis.__fcMem;

export function emptyUsers() { return { users: [], sessions: [], logins: [], recoveries: [] }; }
export function emptyMeta() { return { groupName: 'Bondhon Group', groups: [], createdAt: Date.now() }; }
export function emptyPresence() { return {}; } // {userId: {at, typingChatId, typingAt}}
export function emptyChat() { return { messages: [] }; } // messages: {id,chatId,senderId,senderName,text,createdAt,deleted,deliveredTo[],seenBy{},seenAt{}}

export const loadUsers = () => loadDoc('fc-users', emptyUsers());
export const saveUsers = (d) => saveDoc('fc-users', d);
export const loadMeta = () => loadDoc('fc-meta', emptyMeta());
export const saveMeta = (d) => saveDoc('fc-meta', d);
export const loadPresence = () => loadDoc('fc-presence', emptyPresence());
export const savePresence = (d) => saveDoc('fc-presence', d);
export const loadChat = (chatId) => loadDoc('fc-chat-' + chatId, emptyChat());
export const loadCall = (pairId) => loadDoc('fc-call-' + pairId, null);
export const saveCall = (pairId, d) => saveDoc('fc-call-' + pairId, d);
// Latest message per chat (one small doc) - powers the notifications /
// unread check without loading every chat on every poll.
export const loadLatest = () => loadDoc('fc-latest', { byChat: {} });
export const saveLatest = (d) => saveDoc('fc-latest', d);
export async function noteLatest(msg) {
  try {
    const latest = await loadLatest();
    latest.byChat = latest.byChat || {};
    latest.byChat[msg.chatId] = { id: msg.id, chatId: msg.chatId, senderId: msg.senderId, senderName: msg.senderName, kind: msg.kind || 'text', text: (msg.text || '').slice(0, 80), duration: msg.duration || 0, createdAt: msg.createdAt };
    await saveLatest(latest);
  } catch {}
}
export function callPairId(a, b) { return [a, b].sort().join('-'); }
export const saveChat = (chatId, d) => saveDoc('fc-chat-' + chatId, d);

// ---- Group membership + deletion (v1.6) ----
// A group entry may carry members:[userId]. No list = everyone (groups
// created before v1.6, and the built-in Bondhon Group until the Owner
// customises it). Stale ids (removed accounts) are ignored.
export function groupMembers(group, allUserIds) {
  if (!group || !Array.isArray(group.members)) return allUserIds.slice();
  return group.members.filter(id => allUserIds.includes(id));
}
export function isGroupMember(group, userId, allUserIds) {
  return groupMembers(group, allUserIds).includes(userId);
}
// Find a group entry for a chatId. The built-in Bondhon Group is virtual:
// its members live in meta.builtinMembers (null = everyone) and its
// deletion is the meta.builtinDeleted flag.
export function findGroup(meta, chatId) {
  if (chatId === 'group') return { id: 'group', chatId: 'group', name: meta.groupName || 'Bondhon Group', builtin: true, members: meta.builtinMembers || null, deleted: !!meta.builtinDeleted };
  const g = (meta.groups || []).find(x => x.chatId === chatId);
  return g ? { ...g, builtin: false } : null;
}
// Remove a group entry from fc-meta (CAS). Returns { ok, found }.
export async function removeGroupEntry(chatId) {
  return updateDoc('fc-meta', emptyMeta(), (meta) => {
    if (chatId === 'group') {
      if (meta.builtinDeleted) return false;
      meta.builtinDeleted = true; return true;
    }
    const before = (meta.groups || []).length;
    meta.groups = (meta.groups || []).filter(g => g.chatId !== chatId);
    return meta.groups.length !== before;
  });
}
// Delete a group's chat document, its voice audio files and its latest
// entry. The group entry itself is removed by removeGroupEntry.
export async function deleteGroupDocs(chatId) {
  const chat = await loadChat(chatId);
  const audioIds = (chat.messages || []).filter(m => m.kind === 'voice' && m.audioId).map(m => m.audioId);
  for (const a of audioIds) { try { await delMedia('fc-audio-' + a); } catch {} }
  await deleteDoc('fc-chat-' + chatId);
  try {
    const latest = await loadLatest();
    if (latest.byChat && latest.byChat[chatId]) { delete latest.byChat[chatId]; await saveLatest(latest); }
  } catch {}
  return { messages: (chat.messages || []).length };
}

export async function listChatIds() {
  const keys = await listKeys('fc-chat-');
  return keys.map((k) => k.slice('fc-chat-'.length));
}

export async function listCalls() {
  const keys = await listKeys('fc-call-');
  const out = [];
  for (const k of keys) { try { const d = await loadDoc(k, null); if (d) out.push(d); } catch {} }
  return out;
}

export function publicUser(u) {
  if (!u) return null;
  return { id: u.id, name: u.name, login: u.login, phone: u.phone || '', photo: !!u.photo, role: u.role, blocked: !!u.blocked, createdAt: u.createdAt, lastLoginAt: u.lastLoginAt || null, color: u.color || '#229ED9' };
}
// ---- Personal chat (DM) delete, per user (v1.9) ----
// A DM is one shared document (fc-chat-dm-A-B), so "delete for me" cannot
// erase the document - the other person must keep their history
// (WhatsApp-style Delete Chat). Instead each user records the moment
// they deleted a DM; everything up to that moment is hidden from them
// only. A message, voice message or call that arrives after that moment
// re-opens the chat for them, and sending in the chat clears their own
// hide. The other person's copy is never touched.
export const loadDmHides = () => loadDoc('fc-dmhides', { byUser: {} });
export const saveDmHides = (d) => saveDoc('fc-dmhides', d);
export async function dmHideTs(userId, chatId) {
  const h = await loadDmHides();
  return (h.byUser && h.byUser[userId] && h.byUser[userId][chatId]) || 0;
}
export async function hideDmForUser(userId, chatId) {
  return updateDoc('fc-dmhides', { byUser: {} }, (h) => {
    h.byUser = h.byUser || {};
    h.byUser[userId] = h.byUser[userId] || {};
    h.byUser[userId][chatId] = Date.now();
    return true;
  });
}
export async function unhideDmForUser(userId, chatId) {
  return updateDoc('fc-dmhides', { byUser: {} }, (h) => {
    if (h.byUser && h.byUser[userId] && h.byUser[userId][chatId]) {
      delete h.byUser[userId][chatId];
      return true;
    }
    return false;
  });
}

export function dmChatId(a, b) { return 'dm-' + [a, b].sort().join('-'); }
export function newId(p) { return p + '_' + Date.now().toString(36) + rand(); }

function rand() { return Math.random().toString(36).slice(2, 10); }
