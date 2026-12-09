import { requireMember } from '@/lib/access';
import { get, run } from '@/lib/db';
import { fail, handler } from '@/lib/http';
import { removeMedia } from '@/lib/media';

export const DELETE = handler<{ id: string }>(async (_request, { id }) => {
  const view = get<{ project_id: string; is_primary: number }>('SELECT w.project_id, vw.is_primary FROM views vw JOIN versions v ON v.id = vw.version_id JOIN works w ON w.id = v.work_id WHERE vw.id = ?', id)
    ?? fail(404, '시점을 찾을 수 없습니다.');
  const access = await requireMember(view.project_id);
  if (!access.canUpload) fail(403, '업로드 권한이 없습니다.');
  if (view.is_primary) fail(400, '기본 시점은 삭제할 수 없습니다.');
  run('DELETE FROM views WHERE id = ?', id);
  await removeMedia(`${id}.mp4`, `${id}.jpg`);
});
