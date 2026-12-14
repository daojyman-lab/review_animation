import { requireMember, tokenFrom, workAccess } from '@/lib/access';
import { all, get, run } from '@/lib/db';
import { body, fail, handler, str } from '@/lib/http';
import { removeMedia } from '@/lib/media';
import { sketchOwner } from '@/lib/sketches';
import { workPayload } from '@/lib/payload';

export const GET = handler<{ id: string }>(async (request, { id }) => {
  const access = await workAccess(id, tokenFrom(request));
  return workPayload(id, access, await sketchOwner(access), new URL(request.url).searchParams.get('guest'));
});

export const PATCH = handler<{ id: string }>(async (request, { id }) => {
  const work = get<{ project_id: string }>('SELECT project_id FROM works WHERE id = ?', id) ?? fail(404, '작업을 찾을 수 없습니다.');
  await requireMember(work.project_id);
  const input = await body<{ name?: string; folderId?: string | null }>(request);
  if (input.name !== undefined) run('UPDATE works SET name = ? WHERE id = ?', str(input.name, '작업 이름', 80), id);
  if (input.folderId !== undefined) {
    const folderId = input.folderId || null;
    if (folderId && !get('SELECT 1 FROM folders WHERE id = ? AND project_id = ?', folderId, work.project_id)) fail(400, '폴더를 찾을 수 없습니다.');
    run('UPDATE works SET folder_id = ? WHERE id = ?', folderId, id);
  }
});

export const DELETE = handler<{ id: string }>(async (_request, { id }) => {
  const work = get<{ project_id: string }>('SELECT project_id FROM works WHERE id = ?', id) ?? fail(404, '작업을 찾을 수 없습니다.');
  await requireMember(work.project_id);
  const views = all<{ id: string }>('SELECT vw.id FROM views vw JOIN versions v ON v.id = vw.version_id WHERE v.work_id = ?', id);
  run('DELETE FROM works WHERE id = ?', id);
  await removeMedia(...views.flatMap((view) => [`${view.id}.mp4`, `${view.id}.jpg`]));
});
