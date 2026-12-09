import { requireMember } from '@/lib/access';
import { get, id as newId, now, run } from '@/lib/db';
import { body, fail, handler, str } from '@/lib/http';

export const POST = handler<{ id: string }>(async (request, { id }) => {
  await requireMember(id);
  const input = await body<{ name?: string; folderId?: string | null }>(request);
  const folderId = input.folderId || null;
  if (folderId && !get('SELECT 1 FROM folders WHERE id = ? AND project_id = ?', folderId, id)) fail(400, '폴더를 찾을 수 없습니다.');
  const workId = newId('w_');
  run('INSERT INTO works (id, project_id, folder_id, name, created_at) VALUES (?, ?, ?, ?, ?)', workId, id, folderId, str(input.name, '작업 이름', 80), now());
  return { id: workId };
});
