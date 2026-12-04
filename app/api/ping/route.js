import { pingDb } from '@/lib/store';
import { json } from '@/lib/auth';

// Lightweight wake-up: the app calls this when the login screen opens so
// Neon free tier (sleeps after ~5 idle minutes) is warm by the time the
// user taps Create Account / Log In. No auth, no writes.
export async function GET() {
  try {
    await pingDb();
    return json({ ok: true, awake: true });
  } catch (e) {
    return json({ ok: false, error: 'Database is waking up. Please try again in a few seconds.' }, 503);
  }
}
