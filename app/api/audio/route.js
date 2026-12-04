import { getMedia } from '@/lib/store';
import { json, requireAuth } from '@/lib/auth';

// Streams a voice-message audio file stored in the Neon `docs` table.
// Auth required; the audio is private, so the browser fetches it through
// here with the user's token.
export async function GET(req) {
  const { error } = await requireAuth(req);
  if (error) return error;
  const { searchParams } = new URL(req.url);
  const id = searchParams.get('id') || '';
  if (!id || !/^a_[a-z0-9]+$/.test(id)) return json({ error: 'Audio not found' }, 404);
  const media = await getMedia('fc-audio-' + id);
  if (!media) return json({ error: 'Audio not found' }, 404);
  const buf = Buffer.from(media.base64, 'base64');
  return new Response(buf, { status: 200, headers: { 'Content-Type': media.contentType || 'audio/webm', 'Cache-Control': 'private, max-age=86400' } });
}
