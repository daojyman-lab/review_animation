import { randomBytes } from 'node:crypto';
import { requireAdmin } from '@/lib/access';
import { all, id as newId, now, run, tx } from '@/lib/db';
import { body, fail, handler } from '@/lib/http';

export const POST = handler<{ id: string }>(async (request, { id }) => {
  await requireAdmin(id);
  const input = await body<{ title?: string; workIds?: string[] }>(request);
  const workIds = Array.isArray(input.workIds) ? [...new Set(input.workIds.filter((value) => typeof value === 'string'))] : [];
  if (workIds.length === 0) fail(400, '공유할 작업을 하나 이상 골라 주세요.');
  const valid = new Set(all<{ id: string }>('SELECT id FROM works WHERE project_id = ?', id).map((row) => row.id));
  if (workIds.some((workId) => !valid.has(workId))) fail(400, '이 프로젝트의 작업만 공유할 수 있습니다.');
  const shareId = newId('sh_');
  const token = randomBytes(18).toString('base64url');
  const title = typeof input.title === 'string' && input.title.trim() ? input.title.trim().slice(0, 80) : '리뷰 링크';
  tx(() => {
    run('INSERT INTO shares (id, project_id, token, title, created_at) VALUES (?, ?, ?, ?, ?)', shareId, id, token, title, now());
    workIds.forEach((workId, index) => run('INSERT INTO share_works (share_id, work_id, sort) VALUES (?, ?, ?)', shareId, workId, index));
  });
  return { id: shareId, token };
});
