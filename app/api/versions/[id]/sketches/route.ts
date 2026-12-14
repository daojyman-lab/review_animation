import { tokenFrom, versionAccess } from '@/lib/access';
import { get, now, run, tx } from '@/lib/db';
import { body, fail, handler } from '@/lib/http';
import { cleanStrokes, sketchOwner } from '@/lib/sketches';

type Input = { viewId: string; frame: number; add?: { id: string; stroke: unknown }; remove?: string[] };
const validId = (value: unknown) => typeof value === 'string' && /^sk_[0-9a-f]{32}$/.test(value);

/** A mutation addresses individual strokes. Concurrent reviewers never replace each other's frame. */
export const PUT = handler<{ id: string }>(async (request, { id }) => {
  const { access } = await versionAccess(id, tokenFrom(request));
  if (access.kind === 'guest' && !access.settings.allowExternalFeedback) fail(403, '스케치를 남길 권한이 없습니다.');
  const owner = await sketchOwner(access);
  const { viewId, frame, add, remove } = await body<Input>(request);
  if (typeof viewId !== 'string' || !Number.isInteger(frame)) fail(400, '시점과 프레임을 확인해 주세요.');
  const view = get<{ start: number; total: number }>(
    'SELECT frame_offset start, frame_count total FROM views WHERE id = ? AND version_id = ?', viewId, id);
  if (!view || frame < view.start || frame >= view.start + view.total) fail(400, '이 시점에 없는 프레임입니다.');
  if (add && !remove && validId(add.id)) {
    const [stroke] = cleanStrokes([add.stroke]);
    if (!stroke) fail(400, '스케치 좌표를 확인해 주세요.');
    const result = run(`INSERT INTO frame_sketches (id, view_id, frame, owner, stroke, created_at)
      VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING`, add.id, viewId, frame, owner, JSON.stringify(stroke), now());
    if (!result.changes && !get('SELECT 1 FROM frame_sketches WHERE id = ? AND owner = ? AND view_id = ? AND frame = ? AND stroke = ?',
      add.id, owner, viewId, frame, JSON.stringify(stroke))) fail(409, '스케치가 변경되었습니다.');
    return;
  }
  if (!add && Array.isArray(remove) && remove.length && remove.length <= 1000 && remove.every(validId)) {
    tx(() => {
      for (const key of remove) run('DELETE FROM frame_sketches WHERE id = ? AND owner = ? AND view_id = ? AND frame = ?', key, owner, viewId, frame);
    });
    return;
  }
  fail(400, '스케치를 확인해 주세요.');
});
