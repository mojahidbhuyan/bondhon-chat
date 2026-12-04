import { loadCall, saveCall, callPairId } from '@/lib/store';
import { json, requireAuth } from '@/lib/auth';
import { sendPush } from '@/lib/push';

// WebRTC signaling for 1-to-1 voice/video calls.
// One signaling document per pair (fc-call-<pairId>). The media itself is
// peer-to-peer (WebRTC) and never goes through this server.
// Call signaling docs are ephemeral (overwritten by the next call) - they
// are NOT chat history; chat messages are never auto-deleted.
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
  } else if (action === 'end') {
    doc.state = 'ended'; doc.endedBy = user.id; doc.updatedAt = now;
  } else {
    return json({ error: 'Unknown action' }, 400);
  }
  await saveCall(pairId, doc);
  return json({ ok: true, call: doc });
}
