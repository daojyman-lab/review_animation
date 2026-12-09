import { createUser, findUserByEmail, setSessionCookie } from '@/lib/auth';
import { body, fail, handler, str } from '@/lib/http';

export const POST = handler(async (request) => {
  const input = await body<{ email?: string; name?: string; password?: string }>(request);
  const email = str(input.email, '이메일', 254);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(400, '이메일 주소를 확인해 주세요.');
  const name = str(input.name, '이름', 40);
  const password = typeof input.password === 'string' ? input.password : '';
  if (password.length < 8) fail(400, '비밀번호는 8자 이상으로 정해 주세요.');
  if (findUserByEmail(email)) fail(409, '이미 가입된 이메일입니다. 로그인해 주세요.');
  const user = createUser(email, name, password);
  await setSessionCookie(user.id);
  return { user };
});
