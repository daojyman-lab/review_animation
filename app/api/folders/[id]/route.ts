import { requireMember } from '@/lib/access';
import { get, run } from '@/lib/db';
import { body, fail, handler, str } from '@/lib/http';

function folder(id: string) {
  return get<{ project_id: string }>('SELECT project_id FROM folders WHERE id = ?', id) ?? fail(404, '폴더를 찾을 수 없습니다.');
}

export const PATCH = handler<{ id: string }>(async (request, { id }) => {
  const { project_id } = folder(id);
  await requireMember(project_id);
  const input = await body<{ name?: string; parentId?: string | null }>(request);
  if (input.name !== undefined) run('UPDATE folders SET name = ? WHERE id = ?', str(input.name, '폴더 이름', 80), id);
  if (input.parentId !== undefined) {
    const parentId = input.parentId || null;
    // Refuse to move a folder inside itself.
    let cursor = parentId;
    while (cursor) {
      if (cursor === id) fail(400, '폴더를 자기 안으로 옮길 수 없습니다.');
      cursor = get<{ parent_id: string | null; project_id: string }>('SELECT parent_id, project_id FROM folders WHERE id = ?', cursor)?.parent_id ?? null;
    }
    run('UPDATE folders SET parent_id = ? WHERE id = ?', parentId, id);
  }
});

export const DELETE = handler<{ id: string }>(async (_request, { id }) => {
  const { project_id } = folder(id);
  await requireMember(project_id);
  // Works inside move to the project root rather than being deleted.
  const ids: string[] = [id];
  for (let i = 0; i < ids.length; i++) {
    for (const child of (await import('@/lib/db')).all<{ id: string }>('SELECT id FROM folders WHERE parent_id = ?', ids[i])) ids.push(child.id);
  }
  for (const folderId of ids) run('UPDATE works SET folder_id = NULL WHERE folder_id = ?', folderId);
  run('DELETE FROM folders WHERE id = ?', id);
});
