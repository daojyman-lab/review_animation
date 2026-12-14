import { all, get, id as newId, now, run, tx } from './db';

type Media = { frameCount: number; width: number; height: number; hasThumb: boolean };

/** Append a camera without touching the primary view, version or motion segments. */
export function insertExtraView(versionId: string, viewId: string, media: Media, name: string, offset: number) {
  run(`INSERT INTO views (id, version_id, name, frame_count, width, height, frame_offset, is_primary, has_thumb, sort, created_at)
       SELECT ?, ?, ?, ?, ?, ?, ?, 0, ?, COALESCE(MAX(sort), 0) + 1, ? FROM views WHERE version_id = ?`,
    viewId, versionId, name, media.frameCount, media.width, media.height, offset, media.hasThumb ? 1 : 0, now(), versionId);
}

/**
 * Add the next version of a work with one primary view. The previous version's motion
 * segments carry forward so the uploader only adjusts what changed.
 */
export function insertVersion(workId: string, userId: string, viewId: string, media: Media, viewName = '기본 시점', workDate: string | null = null) {
  return tx(() => {
    const previous = get<{ id: string; number: number }>('SELECT id, number FROM versions WHERE work_id = ? ORDER BY number DESC LIMIT 1', workId);
    const versionId = newId('v_');
    const number = (previous?.number ?? 0) + 1;
    run("INSERT INTO versions (id, work_id, number, status, published, created_by, created_at, work_date) VALUES (?, ?, ?, 'pending', 0, ?, ?, ?)",
      versionId, workId, number, userId, now(), workDate);
    run('INSERT INTO views (id, version_id, name, frame_count, width, height, frame_offset, is_primary, has_thumb, sort, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, 1, ?, 0, ?)',
      viewId, versionId, viewName, media.frameCount, media.width, media.height, media.hasThumb ? 1 : 0, now());
    const last = media.frameCount - 1;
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
}
