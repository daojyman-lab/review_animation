import { requireMember } from '@/lib/access';
import { get, id as newId, now, run } from '@/lib/db';
import { body, fail, handler, str } from '@/lib/http';

export const POST = handler<{ id: string }>(async (request, { id }) => {
  await requireMember(id);
  const input = await body<{ name?: string; parentId?: string | null }>(request);
  const parentId = input.parentId || null;
  if (parentId && !get('SELECT 1 FROM folders WHERE id = ? AND project_id = ?', parentId, id)) fail(400, '상위 폴더를 찾을 수 없습니다.');
  const folderId = newId('f_');
  run('INSERT INTO folders (id, project_id, parent_id, name, created_at) VALUES (?, ?, ?, ?, ?)', folderId, id, parentId, str(input.name, '폴더 이름', 80), now());
  return { id: folderId };
});
