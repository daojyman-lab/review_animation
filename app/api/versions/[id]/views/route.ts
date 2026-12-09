import { requireMember } from '@/lib/access';
import { get, id as newId, now, run } from '@/lib/db';
import { fail, handler } from '@/lib/http';
import { readVideoUpload } from '@/lib/media';

export const POST = handler<{ id: string }>(async (request, { id }) => {
  const version = get<{ project_id: string }>('SELECT w.project_id FROM versions v JOIN works w ON w.id = v.work_id WHERE v.id = ?', id) ?? fail(404, '버전을 찾을 수 없습니다.');
  const access = await requireMember(version.project_id);
  if (!access.canUpload) fail(403, '업로드 권한이 없습니다.');
  const form = await request.formData();
  const name = String(form.get('name') ?? '').trim().slice(0, 40) || fail(400, '시점 이름을 입력해 주세요.');
  const offset = Math.round(Number(form.get('offset') ?? 0));
  if (!Number.isInteger(offset) || offset < 0 || offset > 1800) fail(400, '시작 프레임을 확인해 주세요.');
  const viewId = newId('vw_');
  const media = await readVideoUpload(form, viewId);
  const sort = (get<{ n: number }>('SELECT COUNT(*) AS n FROM views WHERE version_id = ?', id)?.n ?? 0);
  run('INSERT INTO views (id, version_id, name, frame_count, width, height, frame_offset, is_primary, has_thumb, sort, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)',
    viewId, id, name, media.frameCount, media.width, media.height, offset, media.hasThumb ? 1 : 0, sort, now());
  return { id: viewId };
});
