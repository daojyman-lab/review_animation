import { requireMember } from '@/lib/access';
import { all, get, id as newId, now, run, tx } from '@/lib/db';
import { fail, handler } from '@/lib/http';
import { readVideoUpload, removeMedia } from '@/lib/media';

export const POST = handler<{ id: string }>(async (request, { id }) => {
  const work = get<{ project_id: string }>('SELECT project_id FROM works WHERE id = ?', id) ?? fail(404, '작업을 찾을 수 없습니다.');
  const access = await requireMember(work.project_id);
  if (!access.canUpload) fail(403, '이 프로젝트에 업로드 권한이 없습니다.');
  const form = await request.formData();
  const viewId = newId('vw_');
  const media = await readVideoUpload(form, viewId);
  const viewName = String(form.get('viewName') ?? '').trim().slice(0, 40) || '기본 시점';
  try {
    return tx(() => {
      const previous = get<{ id: string; number: number }>('SELECT id, number FROM versions WHERE work_id = ? ORDER BY number DESC LIMIT 1', id);
      const versionId = newId('v_');
      const number = (previous?.number ?? 0) + 1;
      run("INSERT INTO versions (id, work_id, number, status, published, created_by, created_at) VALUES (?, ?, ?, 'pending', 0, ?, ?)",
        versionId, id, number, access.user.id, now());
      run('INSERT INTO views (id, version_id, name, frame_count, width, height, frame_offset, is_primary, has_thumb, sort, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, 1, ?, 0, ?)',
        viewId, versionId, viewName, media.frameCount, media.width, media.height, media.hasThumb ? 1 : 0, now());
      const last = media.frameCount - 1;
      // Bring the previous version's motion segments forward so the uploader only adjusts what changed.
      const segments = previous ? all<{ motion_id: string; merged_from: string; name: string; start_frame: number; end_frame: number; color: number }>(
        'SELECT motion_id, merged_from, name, start_frame, end_frame, color FROM segments WHERE version_id = ? ORDER BY start_frame', previous.id) : [];
      const carried = segments.filter((segment) => segment.start_frame <= last)
        .map((segment) => ({ ...segment, end_frame: Math.min(segment.end_frame, last) }));
      if (carried.length === 0) carried.push({ motion_id: newId('m_'), merged_from: '[]', name: '전체 동작', start_frame: 0, end_frame: last, color: 0 });
      for (const segment of carried) {
        run('INSERT INTO segments (id, version_id, motion_id, merged_from, name, start_frame, end_frame, memo, color) VALUES (?, ?, ?, ?, ?, ?, ?, \'\', ?)',
          newId('s_'), versionId, segment.motion_id, segment.merged_from, segment.name, segment.start_frame, segment.end_frame, segment.color);
      }
      return { id: versionId, number };
    });
  } catch (error) {
    await removeMedia(`${viewId}.mp4`, `${viewId}.jpg`);
    throw error;
  }
});
