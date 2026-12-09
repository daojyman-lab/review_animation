import { clearSession } from '@/lib/auth';
import { handler } from '@/lib/http';

export const POST = handler(async () => { await clearSession(); });
