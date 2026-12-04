import { json, requireAuth } from '@/lib/auth';
import { registerPushToken, removePushToken } from '@/lib/push';

// The phone sends its FCM device token here after the user allows
// notifications. Tokens are stored per user in the fc-push document.
// Without a Firebase service account configured (env FCM_SERVICE_ACCOUNT)
// the tokens are stored but nothing is sent - registration still returns ok.
export async function POST(req) {
  const { error, user } = await requireAuth(req);
  if (error) return error;
  const { token, action } = await req.json().catch(() => ({}));
  if (action === 'remove') {
    await removePushToken(user.id, token);
    return json({ ok: true });
  }
  if (!token) return json({ error: 'No token' }, 400);
  await registerPushToken(user.id, token);
  return json({ ok: true, pushConfigured: !!process.env.FCM_SERVICE_ACCOUNT });
}
