import { requireMember } from '@/lib/access';
import { get, id as newId } from '@/lib/db';
import { insertVersion } from '@/lib/new-version';
import { fail, handler } from '@/lib/http';
import { readVideoUpload, removeMedia } from '@/lib/media';
import { queueReviewCopies } from '@/lib/review-copy';

export const POST = handler<{ id: string }>(async (request, { id }) => {
  const work = get<{ project_id: string }>('SELECT project_id FROM works WHERE id = ?', id) ?? fail(404, '작업을 찾을 수 없습니다.');
  const access = await requireMember(work.project_id);
  if (!access.canUpload) fail(403, '이 프로젝트에 업로드 권한이 없습니다.');
  const form = await request.formData();
  const viewId = newId('vw_');
  const media = await readVideoUpload(form, viewId);
  const viewName = String(form.get('viewName') ?? '').trim().slice(0, 40) || '기본 시점';
  const rawDate = String(form.get('workDate') ?? '');
  const workDate = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) && !Number.isNaN(Date.parse(rawDate)) ? rawDate : null;
  try {
    const version = insertVersion(id, access.user.id, viewId, media, viewName, workDate);
    queueReviewCopies();
    return version;
  } catch (error) {
    await removeMedia(`${viewId}.mp4`, `${viewId}.jpg`);
    throw error;
  }
});
