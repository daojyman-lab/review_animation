import { requireMember } from '@/lib/access';
import { all, get, run } from '@/lib/db';
import { body, fail, handler } from '@/lib/http';
import { removeMedia } from '@/lib/media';

function row(id: string) {
  return get<{ id: string; author_id: string | null; project_id: string; work_id: string }>(
    'SELECT f.id, f.author_id, w.project_id, w.id AS work_id FROM feedback f JOIN versions v ON v.id = f.version_id JOIN works w ON w.id = v.work_id WHERE f.id = ?', id)
    ?? fail(404, '피드백을 찾을 수 없습니다.');
}

export const PATCH = handler<{ id: string }>(async (request, { id }) => {
  const feedback = row(id);
  const access = await requireMember(feedback.project_id);
  const input = await body<{ done?: boolean; versionId?: string; text?: string; motionId?: string | null }>(request);
  if (typeof input.done === 'boolean') {
    const versionId = input.versionId && get('SELECT 1 FROM versions WHERE id = ? AND work_id = ?', input.versionId, feedback.work_id) ? input.versionId : null;
    run('UPDATE feedback SET done = ?, done_by = ?, done_version_id = ? WHERE id = ?', input.done ? 1 : 0, input.done ? access.user.id : null, input.done ? versionId : null, id);
  }
  if (typeof input.text === 'string') {
    if (feedback.author_id !== access.user.id) fail(403, '작성자만 수정할 수 있습니다.');
    run('UPDATE feedback SET text = ? WHERE id = ?', input.text.trim().slice(0, 4000), id);
  }
  if (input.motionId !== undefined) {
    if (!access.canUpload) fail(403, '업로드 권한이 있는 참여자만 할 일을 옮길 수 있습니다.');
    if (input.motionId && !get('SELECT 1 FROM segments s JOIN versions v ON v.id = s.version_id WHERE v.work_id = ? AND s.motion_id = ?', feedback.work_id, input.motionId)) {
      fail(400, '이어갈 구간을 찾을 수 없습니다.');
    }
    run('UPDATE feedback SET motion_id = ? WHERE id = ?', input.motionId || null, id);
  }
});

export const DELETE = handler<{ id: string }>(async (_request, { id }) => {
  const feedback = row(id);
  const access = await requireMember(feedback.project_id);
  if (feedback.author_id !== access.user.id && !access.admin) fail(403, '작성자나 관리자만 삭제할 수 있습니다.');
  const images = all<{ image: string }>('SELECT image FROM feedback WHERE (id = ? OR parent_id = ?) AND image IS NOT NULL', id, id)
    .map((item) => (JSON.parse(item.image) as { file?: string }).file).filter((file): file is string => !!file && /^fbimg_[\w-]+\.png$/.test(file));
  run('DELETE FROM feedback WHERE id = ?', id);
  await removeMedia(...images);
});
