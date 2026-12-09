import { requireMember } from '@/lib/access';
import { get, run } from '@/lib/db';
import { fail, handler } from '@/lib/http';
import { removeMedia } from '@/lib/media';

export const DELETE = handler<{ id: string }>(async (_request, { id }) => {
  const ref = get<{ project_id: string; kind: string }>('SELECT w.project_id, r.kind FROM refs r JOIN works w ON w.id = r.work_id WHERE r.id = ?', id) ?? fail(404, '레퍼런스를 찾을 수 없습니다.');
  await requireMember(ref.project_id);
  run('DELETE FROM refs WHERE id = ?', id);
  if (ref.kind === 'image') await removeMedia(`${id}.img`);
  if (ref.kind === 'video') await removeMedia(`${id}.vid`);
});
