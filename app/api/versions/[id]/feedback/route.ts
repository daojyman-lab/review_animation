import { tokenFrom, versionAccess } from '@/lib/access';
import { get, id as newId, now, run } from '@/lib/db';
import { body, fail, handler } from '@/lib/http';
import { cleanStrokes } from '@/lib/sketches';
import type { Stroke } from '@/lib/types';

type Input = { text?: string; frame?: number | null; endFrame?: number | null; motionId?: string | null; viewId?: string | null; strokes?: Stroke[]; parentId?: string | null; guestName?: string };

export const POST = handler<{ id: string }>(async (request, { id }) => {
  const { access, version } = await versionAccess(id, tokenFrom(request));
  const input = await body<Input>(request);
  const strokes = cleanStrokes(input.strokes);
  const text = typeof input.text === 'string' ? input.text.trim().slice(0, 4000) : '';
  if (!text && strokes.length === 0) fail(400, '코멘트나 스케치를 남겨 주세요.');
  let guestName: string | null = null;
  if (access.kind === 'guest') {
    if (!access.settings.allowExternalFeedback) fail(403, '이 프로젝트는 외부 피드백을 받지 않습니다.');
    guestName = typeof input.guestName === 'string' && input.guestName.trim() ? input.guestName.trim().slice(0, 40) : fail(400, '이름을 입력해 주세요.');
  }
  let parentId: string | null = null;
  let frame: number | null = null;
  let endFrame: number | null = null;
  let motionId: string | null = null;
  let viewId: string | null = null;
  if (input.parentId) {
    const parent = get<{ id: string; parent_id: string | null; work_id: string }>(
      'SELECT f.id, f.parent_id, v.work_id FROM feedback f JOIN versions v ON v.id = f.version_id WHERE f.id = ?', input.parentId);
    if (!parent || parent.work_id !== version.work_id) fail(404, '답글을 달 피드백을 찾을 수 없습니다.');
    parentId = parent!.parent_id ?? parent!.id;
  } else {
    const frameCount = get<{ frame_count: number }>('SELECT frame_count FROM views WHERE version_id = ? AND is_primary = 1', id)?.frame_count ?? 0;
    if (input.frame !== null && input.frame !== undefined) {
      if (!Number.isInteger(input.frame) || input.frame < 0 || (input.endFrame == null && input.frame >= frameCount + 1800)) fail(400, '프레임을 확인해 주세요.');
      frame = input.frame;
    }
    if (input.motionId) {
      if (!get('SELECT 1 FROM segments WHERE version_id = ? AND motion_id = ?', id, input.motionId)) fail(400, '구간을 찾을 수 없습니다.');
      motionId = input.motionId;
    }
    if (input.viewId) {
      if (!get('SELECT 1 FROM views WHERE id = ? AND version_id = ?', input.viewId, id)) fail(400, '시점을 찾을 수 없습니다.');
      viewId = input.viewId;
    }
    // frame and motionId both null = feedback on the whole version.
  }
  if (input.endFrame != null) {
    const camera = get<{ start: number; total: number }>(
      'SELECT frame_offset start, frame_count total FROM views WHERE version_id = ? AND ' + (viewId ? 'id = ?' : 'is_primary = 1'),
      id, ...(viewId ? [viewId] : []));
    if (!camera || !Number.isInteger(input.endFrame) || frame === null || frame < camera.start ||
        input.endFrame < frame || input.endFrame >= camera.start + camera.total) fail(400, '시작과 끝 프레임을 영상 범위 안에서 확인해 주세요.');
    if (input.endFrame !== frame) endFrame = input.endFrame;
  }
  const feedbackId = newId('fb_');
  run(`INSERT INTO feedback (id, version_id, view_id, frame, end_frame, motion_id, parent_id, text, strokes, author_id, guest_name, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, feedbackId, id, viewId, frame, endFrame, motionId, parentId, text, JSON.stringify(strokes),
    access.kind === 'member' ? access.user.id : null, guestName, now());
  return { id: feedbackId };
});
