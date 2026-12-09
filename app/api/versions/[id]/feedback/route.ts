import { tokenFrom, versionAccess } from '@/lib/access';
import { get, id as newId, now, run } from '@/lib/db';
import { body, fail, handler } from '@/lib/http';
import { STROKE_TOOLS, type Stroke, type StrokeTool } from '@/lib/types';

type Input = { text?: string; frame?: number | null; motionId?: string | null; viewId?: string | null; strokes?: Stroke[]; parentId?: string | null; guestName?: string };

function cleanStrokes(value: unknown): Stroke[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 200).map((stroke) => ({
    color: typeof stroke?.color === 'string' && /^#[0-9a-f]{6}$/i.test(stroke.color) ? stroke.color : '#ff4d4f',
    width: Math.min(40, Math.max(1, Number(stroke?.width) || 4)),
    points: (Array.isArray(stroke?.points) ? stroke.points : []).slice(0, 4000)
      .map((point: unknown) => Array.isArray(point) ? [Number(point[0]), Number(point[1])] as [number, number] : null)
      .filter((point: [number, number] | null): point is [number, number] => !!point && point.every((n) => Number.isFinite(n) && n >= -0.5 && n <= 1.5))
      .map(([x, y]: [number, number]) => [Math.round(x * 10000) / 10000, Math.round(y * 10000) / 10000] as [number, number]),
    ...(STROKE_TOOLS.includes(stroke?.tool) && stroke.tool !== 'pen' ? { tool: stroke.tool as StrokeTool } : {}),
    ...(Number.isFinite(Number(stroke?.opacity)) && Number(stroke.opacity) < 1 ? { opacity: Math.max(0.05, Math.round(Number(stroke.opacity) * 100) / 100) } : {}),
  })).filter((stroke) => stroke.points.length > 0);
}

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
      if (!Number.isInteger(input.frame) || input.frame < 0 || input.frame >= frameCount + 1800) fail(400, '프레임을 확인해 주세요.');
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
    if (frame === null && motionId === null) fail(400, '프레임이나 구간을 선택해 주세요.');
  }
  const feedbackId = newId('fb_');
  run(`INSERT INTO feedback (id, version_id, view_id, frame, motion_id, parent_id, text, strokes, author_id, guest_name, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, feedbackId, id, viewId, frame, motionId, parentId, text, JSON.stringify(strokes),
    access.kind === 'member' ? access.user.id : null, guestName, now());
  return { id: feedbackId };
});
