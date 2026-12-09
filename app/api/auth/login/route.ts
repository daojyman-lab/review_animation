import { findUserByEmail, setSessionCookie, verifyPassword } from '@/lib/auth';
import { body, fail, handler } from '@/lib/http';

export const POST = handler(async (request) => {
  const input = await body<{ email?: string; password?: string }>(request);
  const user = typeof input.email === 'string' ? findUserByEmail(input.email) : undefined;
  if (!user || typeof input.password !== 'string' || !verifyPassword(input.password, user.pw_hash)) {
    fail(401, '이메일 또는 비밀번호가 맞지 않습니다.');
  }
  await setSessionCookie(user!.id);
  return { ok: true };
});
