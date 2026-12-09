import { currentUser } from '@/lib/auth';
import { handler } from '@/lib/http';

export const dynamic = 'force-dynamic';

/** Lets the login form confirm the browser really kept the session cookie. */
export const GET = handler(async () => {
  const user = await currentUser();
  return { user: user ? { name: user.name } : null };
});
