import { requireMember } from '@/lib/access';
import { get, id as newId, run, tx } from '@/lib/db';
import { body, fail, handler } from '@/lib/http';

type Input = { motionId?: string; mergedFrom?: string[]; name?: string; start?: number; end?: number; memo?: string; color?: number };

export const PUT = handler<{ id: string }>(async (request, { id }) => {
  const version = get<{ project_id: string }>('SELECT w.project_id FROM versions v JOIN works w ON w.id = v.work_id WHERE v.id = ?', id) ?? fail(404, '버전을 찾을 수 없습니다.');
  const access = await requireMember(version.project_id);
  if (!access.canUpload) fail(403, '업로드 권한이 있는 참여자만 구간을 편집할 수 있습니다.');
  const frameCount = get<{ frame_count: number }>('SELECT frame_count FROM views WHERE version_id = ? AND is_primary = 1', id)?.frame_count ?? 0;
  const input = await body<{ segments?: Input[] }>(request);
  if (!Array.isArray(input.segments) || input.segments.length === 0) fail(400, '구간을 하나 이상 지정해 주세요.');
  const motionPattern = /^m_[\w-]{4,40}$/;
  const segments = input.segments!.map((segment) => {
    const start = Number(segment.start);
    const end = Number(segment.end);
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || end >= frameCount || start > end) fail(400, '구간의 시작·끝 프레임을 확인해 주세요.');
    const name = typeof segment.name === 'string' && segment.name.trim() ? segment.name.trim().slice(0, 40) : fail(400, '구간 이름을 입력해 주세요.');
    const motionId = typeof segment.motionId === 'string' && motionPattern.test(segment.motionId) ? segment.motionId : newId('m_');
    const mergedFrom = Array.isArray(segment.mergedFrom) ? segment.mergedFrom.filter((value) => typeof value === 'string' && motionPattern.test(value)).slice(0, 20) : [];
    return { motionId, mergedFrom, name, start, end, memo: typeof segment.memo === 'string' ? segment.memo.slice(0, 2000) : '', color: Number.isInteger(segment.color) ? segment.color! % 8 : 0 };
  }).sort((a, b) => a.start - b.start);
  for (let i = 1; i < segments.length; i++) {
    if (segments[i].start <= segments[i - 1].end) fail(400, `'${segments[i - 1].name}'와 '${segments[i].name}' 구간이 겹칩니다.`);
  }
  if (new Set(segments.map((segment) => segment.motionId)).size !== segments.length) fail(400, '같은 동작이 두 번 지정되었습니다.');
  tx(() => {
    run('DELETE FROM segments WHERE version_id = ?', id);
    for (const segment of segments) {
      run('INSERT INTO segments (id, version_id, motion_id, merged_from, name, start_frame, end_frame, memo, color) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        newId('s_'), id, segment.motionId, JSON.stringify(segment.mergedFrom), segment.name, segment.start, segment.end, segment.memo, segment.color);
    }
  });
});
