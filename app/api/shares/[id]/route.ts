import { requireAdmin } from '@/lib/access';
import { get, run } from '@/lib/db';
import { body, fail, handler } from '@/lib/http';

export const PATCH = handler<{ id: string }>(async (request, { id }) => {
  const share = get<{ project_id: string }>('SELECT project_id FROM shares WHERE id = ?', id) ?? fail(404, '공유 링크를 찾을 수 없습니다.');
  await requireAdmin(share.project_id);
  const input = await body<{ revoked?: boolean }>(request);
  if (typeof input.revoked === 'boolean') run('UPDATE shares SET revoked = ? WHERE id = ?', input.revoked ? 1 : 0, id);
});

export const DELETE = handler<{ id: string }>(async (_request, { id }) => {
  const share = get<{ project_id: string }>('SELECT project_id FROM shares WHERE id = ?', id) ?? fail(404, '공유 링크를 찾을 수 없습니다.');
  await requireAdmin(share.project_id);
  run('DELETE FROM shares WHERE id = ?', id);
});
