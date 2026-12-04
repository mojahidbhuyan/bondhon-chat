import { loadCall, saveCall, callPairId, updateChatDoc, noteLatest } from '@/lib/store';
import { json, requireAuth } from '@/lib/auth';
import { sendPush } from '@/lib/push';

// WebRTC signaling for 1-to-1 voice/video calls.
// One signaling document per pair (fc-call-<pairId>). The media itself is
// peer-to-peer (WebRTC) and never goes through this server.
// Call signaling docs are ephemeral (overwritten by the next call) - they
// are NOT chat history; chat messages are never auto-deleted.
//
// v1.8 - Call history: when a call ends, is declined or goes unanswered,
// a call-log entry is written into the pair's 1-to-1 chat as a message
// with kind 'call', exactly like a text/voice message - so it is saved
// forever, survives reloads, shows in the chat list preview, and both
// phones see it. The entry id is deterministic (calllog_<pairId>_<started>)
// and the append dedupes on it, so both sides ending the same call can
// never create two entries.
function fmtDur(s) { s = Math.max(0, Math.round(s || 0)); return Math.floor(s / 60) + ':' + ('0' + (s % 60)).slice(-2); }
async function logCallToChat(doc, status, durationSec) {
  const chatId = 'dm-' + doc.id;
  const dur = Math.max(0, Math.min(86400, Math.round(Number(durationSec) || 0)));
  const kindWord = doc.kind === 'video' ? 'Video call' : 'Voice call';
  // Neutral text stored for the chat-list preview; each phone renders its
  // own outgoing/incoming wording from callStatus + callerId.
  const text = status === 'answered' ? kindWord + (dur > 0 ? ' • ' + fmtDur(dur) : '') : 'Missed ' + kindWord.toLowerCase();
  const msg = {
    id: 'calllog_' + doc.id + '_' + doc.createdAt, chatId, senderId: doc.from, senderName: doc.fromName,
    kind: 'call', callKind: doc.kind, callStatus: status, durationSec: dur,
    callerId: doc.from, callerName: doc.fromName, calleeId: doc.to,
    text, createdAt: Date.now(), deleted: false, deliveredTo: [], seenBy: {}, seenAt: {},
  };
  const res = await updateChatDoc(chatId, (chat) => {
    if ((chat.messages || []).some(m => m.id === msg.id)) return false;
    chat.messages.push(msg);
    return true;
  });
  if (res.ok && res.changed) noteLatest(msg);
  return res.ok;
}
export async function POST(req) {
  const { error, user } = await requireAuth(req);
  if (error) return error;
  const body = await req.json().catch(() => ({}));
  const { action, toUserId, kind, sdp, candidate } = body;
  if (!toUserId) return json({ error: 'Who do you want to call?' }, 400);
  const pairId = callPairId(user.id, toUserId);
  let doc = await loadCall(pairId);
  const now = Date.now();
  if (action === 'offer') {
    if (!sdp) return json({ error: 'Offer is required' }, 400);
    doc = { id: pairId, from: user.id, fromName: user.name, to: toUserId, kind: kind === 'video' ? 'video' : 'voice', state: 'ringing', offer: sdp, answer: null, callerIce: [], calleeIce: [], createdAt: now, updatedAt: now };
    await saveCall(pairId, doc);
    // High-priority push so the receiver's phone rings even with the app
    // closed. Awaited on purpose: on serverless the function freezes after
    // the response, so a fire-and-forget push never runs. sendPush never
    // throws, so awaiting it cannot delay or break the offer.
    await sendPush({ kind: 'call', callKind: doc.kind, chatId: 'dm-' + pairId, userIds: [toUserId], title: user.name, body: user.name + ' is calling you', callId: pairId });
    return json({ ok: true, call: doc });
  }
  if (!doc) return json({ error: 'No call found' }, 404);
  if (action === 'answer') {
    if (doc.to !== user.id) return json({ error: 'Only the person being called can answer' }, 403);
    if (!sdp) return json({ error: 'Answer is required' }, 400);
    doc.answer = sdp; doc.state = 'answered'; doc.updatedAt = now;
  } else if (action === 'ice') {
    if (!candidate) return json({ error: 'Candidate is required' }, 400);
    const key = doc.from === user.id ? 'callerIce' : 'calleeIce';
    const list = doc[key] || [];
    const c = typeof candidate === 'string' ? candidate : candidate.candidate;
    if (c && !list.some(x => (typeof x === 'string' ? x : x.candidate) === c)) list.push(candidate);
    doc[key] = list.slice(-50); doc.updatedAt = now;
  } else if (action === 'reject') {
    if (doc.to !== user.id) return json({ error: 'Only the person being called can decline' }, 403);
    doc.state = 'rejected'; doc.updatedAt = now;
    // Declined = missed for the callee: write the call-log entry now.
    // The caller only polls 'rejected' and ends silently, so this is the
    // one place the entry is written for a declined call.
    try { await logCallToChat(doc, 'declined', 0); } catch {}
  } else if (action === 'end') {
    // Ended by either side. Answered calls log with the duration the
    // ending phone measured; a call that was still ringing logs as
    // no-answer (missed). Both sides may send 'end' - the deterministic
    // entry id dedupes, so only one entry ever lands.
    const wasAnswered = doc.state === 'answered';
    const status = wasAnswered ? 'answered' : 'no-answer';
    doc.state = 'ended'; doc.endedBy = user.id; doc.updatedAt = now;
    try { await logCallToChat(doc, status, wasAnswered ? body.durationSec : 0); } catch {}
  } else {
    return json({ error: 'Unknown action' }, 400);
  }
  await saveCall(pairId, doc);
  return json({ ok: true, call: doc });
}
