import { updateDoc, emptyMeta, newId } from '@/lib/store';
import { json, requireAuth } from '@/lib/auth';

// Create a new group chat. Any member can create one; everyone in
// Bondhon Chat is in every group (the app is for 5-6 known people).
// The built-in Bondhon Group is not touched by this - it stays as it is.
export async function POST(req) {
  const { error, user } = await requireAuth(req);
  if (error) return error;
  const { name } = await req.json().catch(() => ({}));
  const n = String(name || '').trim().slice(0, 40);
  if (!n) return json({ error: 'Enter a group name' }, 400);
  let created = null, tooMany = false;
  const res = await updateDoc('fc-meta', emptyMeta(), (meta) => {
    meta.groups = meta.groups || [];
    if (meta.groups.length >= 10) { tooMany = true; return false; }
    const id = newId('g');
    created = { id, chatId: 'group-' + id, name: n, createdBy: user.id, createdAt: Date.now() };
    meta.groups.push(created);
    return true;
  });
  if (tooMany) return json({ error: 'Too many groups' }, 400);
  if (!res.ok || !created) return json({ error: 'Could not create the group. Please try again.' }, 500);
  return json({ group: created }, 201);
}
