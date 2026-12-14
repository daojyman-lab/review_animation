import { requireMember } from '@/lib/access';
import { get, run } from '@/lib/db';
import { body, fail, handler } from '@/lib/http';
import { removeMedia } from '@/lib/media';

/** Re-file a reference: change its version (null = 공통) or its motion segment (null = 작업 전체). */
export const PATCH = handler<{ id: string }>(async (request, { id }) => {
  const ref = get<{ project_id: string; work_id: string }>('SELECT w.project_id, r.work_id FROM refs r JOIN works w ON w.id = r.work_id WHERE r.id = ?', id) ?? fail(404, '레퍼런스를 찾을 수 없습니다.');
  await requireMember(ref.project_id);
  const input = await body<{ versionId?: string | null; motionId?: string | null }>(request);
  if (input.versionId !== undefined) {
    const versionId = input.versionId || null;
    if (versionId && !get('SELECT 1 FROM versions WHERE id = ? AND work_id = ?', versionId, ref.work_id)) fail(400, '버전을 찾을 수 없습니다.');
    run('UPDATE refs SET version_id = ? WHERE id = ?', versionId, id);
  }
  if (input.motionId !== undefined) {
    const motionId = input.motionId || null;
    if (motionId && !get('SELECT 1 FROM segments s JOIN versions v ON v.id = s.version_id WHERE v.work_id = ? AND s.motion_id = ?', ref.work_id, motionId)) fail(400, '구간을 찾을 수 없습니다.');
    run('UPDATE refs SET motion_id = ? WHERE id = ?', motionId, id);
  }
});

export const DELETE = handler<{ id: string }>(async (_request, { id }) => {
  const ref = get<{ project_id: string; kind: string }>('SELECT w.project_id, r.kind FROM refs r JOIN works w ON w.id = r.work_id WHERE r.id = ?', id) ?? fail(404, '레퍼런스를 찾을 수 없습니다.');
  await requireMember(ref.project_id);
  run('DELETE FROM refs WHERE id = ?', id);
  if (ref.kind === 'image') await removeMedia(`${id}.img`);
  if (ref.kind === 'video') await removeMedia(`${id}.vid`);
});
