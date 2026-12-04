import { json } from '@/lib/auth';
import { storeMode } from '@/lib/store';
export async function GET() { return json({ ok: true, storeMode, history: 'forever - no auto-delete' }); }
