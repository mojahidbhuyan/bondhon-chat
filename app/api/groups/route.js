import { updateDoc, emptyMeta, newId, loadUsers, loadMeta, findGroup, removeGroupEntry, deleteGroupDocs } from '@/lib/store';
import { json, requireAuth } from '@/lib/auth';

// Groups: create, add/remove members, delete.
// - Any member can create a group; a new group starts with everyone in it.
// - Only the Owner/Admin can add/remove members or delete a group.
// - The built-in Bondhon Group can be deleted by the Owner too, but only
//   when the Owner chooses to - it is never deleted by default.
// - Deleting a group removes its entry, its chat document, its voice
//   audio files and its latest entry, so it vanishes from every list.
function ownerOnly(user) {
  return user.role === 'owner' ? null : json({ error: 'Only the Owner/Admin can do this' }, 403);
}

export async function POST(req) {
  const { error, user } = await requireAuth(req);
  if (error) return error;
  const body = await req.json().catch(() => ({}));
  const action = body.action;

  // ---- Create a new group (any member) ----
  if (!action) {
    const { name } = body;
    const n = String(name || '').trim().slice(0, 40);
    if (!n) return json({ error: 'Enter a group name' }, 400);
    const db = await loadUsers();
    const allIds = db.users.map(u => u.id);
    let created = null, tooMany = false;
    const res = await updateDoc('fc-meta', emptyMeta(), (meta) => {
      meta.groups = meta.groups || [];
      if (meta.groups.length >= 10) { tooMany = true; return false; }
      const id = newId('g');
      // A new group starts with everyone as a member, as before.
      created = { id, chatId: 'group-' + id, name: n, createdBy: user.id, createdAt: Date.now(), members: allIds.slice() };
      meta.groups.push(created);
      return true;
    });
    if (tooMany) return json({ error: 'Too many groups' }, 400);
    if (!res.ok || !created) return json({ error: 'Could not create the group. Please try again.' }, 500);
    return json({ group: created }, 201);
  }

  // ---- Owner-only actions ----
  const denied = ownerOnly(user);
  if (denied) return denied;
  const chatId = String(body.chatId || '');
  if (!chatId) return json({ error: 'Group not found' }, 404);

  if (action === 'delete') return doDelete(chatId);

  if (action === 'addMember' || action === 'removeMember') {
    const targetId = String(body.userId || '');
    if (!targetId) return json({ error: 'Member not found' }, 404);
    if (action === 'removeMember' && targetId === user.id) return json({ error: 'You cannot remove yourself from a group' }, 400);
    const db = await loadUsers();
    const target = db.users.find(u => u.id === targetId);
    if (!target || target.blocked) return json({ error: 'Member not found' }, 404);
    const allIds = db.users.map(u => u.id);
    let changed = false, found = false;
    const res = await updateDoc('fc-meta', emptyMeta(), (meta) => {
      const g = findGroup(meta, chatId);
      if (!g) return false;
      found = true;
      let members = g.members;
      if (!Array.isArray(members)) members = allIds.slice(); // pre-v1.6 group = everyone
      if (action === 'addMember') {
        if (!members.includes(targetId)) { members.push(targetId); changed = true; }
      } else {
        if (members.includes(targetId)) { members = members.filter(id => id !== targetId); changed = true; }
      }
      if (chatId === 'group') meta.builtinMembers = members;
      else { const entry = meta.groups.find(x => x.chatId === chatId); if (entry) entry.members = members; }
      return changed;
    });
    if (!found) return json({ error: 'Group not found' }, 404);
    if (!res.ok) return json({ error: 'Could not update the group. Please try again.' }, 500);
    return json({ ok: true, changed });
  }

  return json({ error: 'Unknown action' }, 400);
}

async function doDelete(chatId) {
  const meta = await loadMeta();
  const g = findGroup(meta, chatId);
  if (!g || g.deleted) return json({ error: 'Group not found' }, 404);
  const entry = await removeGroupEntry(chatId);
  if (!entry.ok) return json({ error: 'Could not delete the group. Please try again.' }, 500);
  const gone = await deleteGroupDocs(chatId);
  return json({ ok: true, deletedMessages: gone.messages });
}

export async function DELETE(req) {
  const { error, user } = await requireAuth(req);
  if (error) return error;
  const denied = ownerOnly(user);
  if (denied) return denied;
  const { searchParams } = new URL(req.url);
  const chatId = String(searchParams.get('chatId') || '');
  if (!chatId) return json({ error: 'Group not found' }, 404);
  return doDelete(chatId);
}
