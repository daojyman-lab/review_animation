import { requireAdmin } from '@/lib/access';
import { normalizeEmail } from '@/lib/auth';
import { get, now, run } from '@/lib/db';
import { body, fail, handler } from '@/lib/http';
import { projectRow } from '@/lib/access';

export const POST = handler<{ id: string }>(async (request, { id }) => {
  await requireAdmin(id);
  const input = await body<{ email?: string; role?: string; canUpload?: boolean }>(request);
  const email = typeof input.email === 'string' ? normalizeEmail(input.email) : '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) fail(400, '초대할 이메일 주소를 확인해 주세요.');
  const role = input.role === 'admin' ? 'admin' : 'member';
  const canUpload = input.canUpload === false ? 0 : 1;
  const existing = get('SELECT 1 FROM members WHERE project_id = ? AND email = ?', id, email);
  if (existing) run('UPDATE members SET role = ?, can_upload = ? WHERE project_id = ? AND email = ?', role, canUpload, id, email);
  else run('INSERT INTO members (project_id, email, role, can_upload, created_at) VALUES (?, ?, ?, ?, ?)', id, email, role, canUpload, now());
});

export const DELETE = handler<{ id: string }>(async (request, { id }) => {
  await requireAdmin(id);
  const email = normalizeEmail(new URL(request.url).searchParams.get('email') ?? '');
  const owner = get<{ email: string }>('SELECT u.email FROM users u WHERE u.id = ?', projectRow(id)!.owner_id);
  if (owner?.email === email) fail(400, '프로젝트를 만든 관리자는 내보낼 수 없습니다.');
  run('DELETE FROM members WHERE project_id = ? AND email = ?', id, email);
});
