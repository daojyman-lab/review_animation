import { requireMember } from '@/lib/access';
import { all, get, now, run, tx } from '@/lib/db';
import { body, fail, handler } from '@/lib/http';
import { removeMedia } from '@/lib/media';

function row(id: string) {
  return get<{ id: string; author_id: string | null; project_id: string; work_id: string; parent_id: string | null }>(
    'SELECT f.id, f.author_id, f.parent_id, w.project_id, w.id AS work_id FROM feedback f JOIN versions v ON v.id = f.version_id JOIN works w ON w.id = v.work_id WHERE f.id = ?', id)
    ?? fail(404, '피드백을 찾을 수 없습니다.');
}

export const PATCH = handler<{ id: string }>(async (request, { id }) => {
  const feedback = row(id);
  const access = await requireMember(feedback.project_id);
  const input = await body<{ done?: boolean; versionId?: string; text?: string; originalText?: string; motionId?: string | null }>(request);
  tx(() => {
    if (input.text !== undefined) {
      if (feedback.author_id !== access.user.id) fail(403, '작성자만 수정할 수 있습니다.');
      if (typeof input.text !== 'string' || !input.text.trim()) fail(400, '수정할 내용을 입력해 주세요.');
      const text = input.text.trim();
      if (text.length > 4000) fail(400, '내용은 4000자 이내로 입력해 주세요.');
      const current = get<{ text: string }>('SELECT text FROM feedback WHERE id = ?', id) ?? fail(404, '피드백을 찾을 수 없습니다.');
      if (current.text !== text) {
        if (input.originalText !== undefined && input.originalText !== current.text) fail(409, '다른 화면에서 내용이 변경됐습니다. 새로고침 후 다시 확인해 주세요.');
        run('UPDATE feedback SET text = ?, edited_at = ? WHERE id = ?', text, now(), id);
      }
    }
    if (typeof input.done === 'boolean') {
      const versionId = input.versionId && get('SELECT 1 FROM versions WHERE id = ? AND work_id = ?', input.versionId, feedback.work_id) ? input.versionId : null;
      run('UPDATE feedback SET done = ?, done_by = ?, done_version_id = ? WHERE id = ?', input.done ? 1 : 0, input.done ? access.user.id : null, input.done ? versionId : null, id);
    }
    if (input.motionId !== undefined) {
      if (!access.canUpload) fail(403, '업로드 권한이 있는 참여자만 할 일을 옮길 수 있습니다.');
      if (input.motionId && !get('SELECT 1 FROM segments s JOIN versions v ON v.id = s.version_id WHERE v.work_id = ? AND s.motion_id = ?', feedback.work_id, input.motionId)) {
        fail(400, '이어갈 구간을 찾을 수 없습니다.');
      }
      run('UPDATE feedback SET motion_id = ? WHERE id = ?', input.motionId || null, id);
    }
  });
});

export const DELETE = handler<{ id: string }>(async (request, { id }) => {
  const feedback = row(id);
  const access = await requireMember(feedback.project_id);
  if (feedback.author_id !== access.user.id && !access.admin) fail(403, '작성자나 관리자만 삭제할 수 있습니다.');
  // A reply-only action must never fall through to a cascading thread deletion.
  const parentId = new URL(request.url).searchParams.get('parentId');
  if (parentId !== null && feedback.parent_id !== parentId) fail(404, '해당 피드백의 답글을 찾을 수 없습니다.');
  const images = all<{ image: string }>('SELECT image FROM feedback WHERE (id = ? OR parent_id = ?) AND image IS NOT NULL', id, id)
    .map((item) => (JSON.parse(item.image) as { file?: string }).file).filter((file): file is string => !!file && /^fbimg_[\w-]+\.png$/.test(file));
  run('DELETE FROM feedback WHERE id = ?', id);
  await removeMedia(...images);
});
