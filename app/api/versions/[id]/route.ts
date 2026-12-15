import { requireMember } from '@/lib/access';
import { all, get, now, run } from '@/lib/db';
import { body, fail, handler } from '@/lib/http';
import { removeMedia } from '@/lib/media';

function version(id: string) {
  return get<{ id: string; project_id: string; work_id: string; published: number }>(
    'SELECT v.id, v.work_id, v.published, w.project_id FROM versions v JOIN works w ON w.id = v.work_id WHERE v.id = ?', id) ?? fail(404, '버전을 찾을 수 없습니다.');
}

export const PATCH = handler<{ id: string }>(async (request, { id }) => {
  const row = version(id);
  const access = await requireMember(row.project_id);
  const input = await body<{ status?: string; publish?: boolean; workDate?: string | null }>(request);
  if (input.status !== undefined) {
    if (!['pending', 'changes_requested', 'approved'].includes(input.status)) fail(400, '검토 상태를 확인해 주세요.');
    run('UPDATE versions SET status = ? WHERE id = ?', input.status, id);
  }
  if (input.workDate !== undefined) {
    if (!access.canUpload) fail(403, '업로드 권한이 있는 참여자만 작업 날짜를 바꿀 수 있습니다.');
    const value = input.workDate || null;
    if (value !== null && (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(value)))) fail(400, '날짜를 확인해 주세요.');
    run('UPDATE versions SET work_date = ? WHERE id = ?', value, id);
  }
  if (input.publish !== undefined) {
    if (!access.canUpload) fail(403, '업로드 권한이 있는 참여자만 공개할 수 있습니다.');
    run('UPDATE versions SET published = ?, published_at = ? WHERE id = ?', input.publish ? 1 : 0, input.publish ? now() : null, id);
  }
});

export const DELETE = handler<{ id: string }>(async (_request, { id }) => {
  const row = version(id);
  const access = await requireMember(row.project_id);
  if (!access.canUpload) fail(403, '업로드 권한이 없습니다.');
  if (row.published && !access.admin) fail(403, '공개된 버전은 관리자만 삭제할 수 있습니다.');
  const views = all<{ id: string }>('SELECT id FROM views WHERE version_id = ?', id);
  // References tied to this version are kept as shared ones instead of disappearing.
  run('UPDATE refs SET version_id = NULL, frame = NULL WHERE version_id = ?', id);
  run('DELETE FROM versions WHERE id = ?', id);
  await removeMedia(...views.flatMap((view) => [`${view.id}.mp4`, `${view.id}.jpg`]));
});
