import { updateChatDoc, newId, noteLatest, putMedia, deleteDoc, loadMeta, loadUsers, findGroup, isGroupMember, unhideDmForUser } from '@/lib/store';
import { json, requireAuth } from '@/lib/auth';
import { notifyUsers } from '@/lib/push';

const MAX_B64 = 1500000; // ~1.1 MB of audio after base64 decoding
// MediaRecorder on Android sends data URLs with codec parameters, e.g.
// data:audio/webm;codecs=opus;base64,...  - the old regex only accepted
// data:audio/webm;base64,... and rejected every real phone recording.
// This pattern accepts optional ;param=value parts before ;base64.
const AUDIO_RE = /^data:audio\/[a-z0-9.+-]+(?:;[a-z0-9.+-]+=[^;,]+)*;base64,(.+)$/i;

export async function POST(req) {
  const { error, user } = await requireAuth(req);
  if (error) return error;
  const body = await req.json().catch(() => ({}));
  const { chatId, audio, mime, duration } = body;
  const dur = Math.max(0, Math.floor(Number(duration || 0)));
  if (dur < 1) return json({ error: 'Recording too short' }, 400);
  if (dur > 60) return json({ error: 'Voice message is too long (max 60 seconds)' }, 400);
  if (!audio || typeof audio !== 'string') return json({ error: 'No audio received' }, 400);
  const m = audio.match(AUDIO_RE);
  if (!m) return json({ error: 'Audio format not supported' }, 400);
  const b64 = m[1];
  if (!b64 || b64.length > MAX_B64) return json({ error: 'Voice message is too large. Try a shorter one.' }, 400);
  // The mime type is stored without its codec parameters, so the audio
  // route can serve it with a clean Content-Type the player accepts.
  const type = (typeof mime === 'string' && mime.startsWith('audio/')) ? mime.split(';')[0] : 'audio/webm';
  const audioId = newId('a');
  const cid = chatId || 'group';
  // Only a group's members may send voice messages in it.
  if (!cid.startsWith('dm-')) {
    const [meta, db] = await Promise.all([loadMeta(), loadUsers()]);
    const g = findGroup(meta, cid);
    if (!g || g.deleted) return json({ error: 'Group not found' }, 404);
    if (!isGroupMember(g, user.id, db.users.map(u => u.id))) return json({ error: 'You are not a member of this group' }, 403);
  }
  const msg = { id: newId('m'), chatId: cid, senderId: user.id, senderName: user.name, kind: 'voice', audioId, duration: dur, text: '', createdAt: Date.now(), deleted: false, deliveredTo: [], seenBy: {}, seenAt: {} };
  // Save the audio and append the message at the same time, and check the
  // write really landed. If it did not, the audio is deleted again so no
  // orphan is left, and the phone gets a real 500 instead of a fake 201.
  const res = await Promise.allSettled([
    putMedia('fc-audio-' + audioId, type, b64),
    updateChatDoc(cid, (chat) => { chat.messages.push(msg); return true; }),
  ]);
  const audioOk = res[0].status === 'fulfilled';
  const chatOk = res[1].status === 'fulfilled' && res[1].value && res[1].value.ok;
  if (!audioOk || !chatOk) {
    if (audioOk) deleteDoc('fc-audio-' + audioId).catch(() => {});
    return json({ error: 'Could not send the audio. Please try again.' }, 500);
  }
  // v1.9: sending a voice message in a DM I deleted re-opens it for me.
  if (cid.startsWith('dm-')) { try { await unhideDmForUser(user.id, cid); } catch {} }
  noteLatest(msg);
  await notifyUsers({ chatId: cid, fromUserId: user.id, title: user.name, body: 'Voice message (' + dur + 's)', kind: 'voice', messageId: msg.id });
  return json({ message: msg }, 201);
}
