import { requireMember } from '@/lib/access';
import { get, id as newId, now, run, tx } from '@/lib/db';
import { body, fail, handler } from '@/lib/http';
import { cleanColor, cleanPoints } from '@/lib/trajectory';

type Layer = { name?: string; color?: string; source?: string; points?: unknown; viewId?: string | null };

export const POST = handler<{ id: string }>(async (request, { id }) => {
  const version = get<{ project_id: string }>('SELECT w.project_id FROM versions v JOIN works w ON w.id = v.work_id WHERE v.id = ?', id) ?? fail(404, '버전을 찾을 수 없습니다.');
  const access = await requireMember(version.project_id);
  const input = await body<{ layers?: Layer[] }>(request);
  if (!Array.isArray(input.layers) || input.layers.length === 0 || input.layers.length > 50) fail(400, '추가할 궤적을 골라 주세요.');
  const ids: string[] = [];
  tx(() => {
    for (const layer of input.layers!) {
      const viewId = layer.viewId || null;
      if (viewId && !get('SELECT 1 FROM views WHERE id = ? AND version_id = ?', viewId, id)) fail(400, '시점을 찾을 수 없습니다.');
      const name = typeof layer.name === 'string' && layer.name.trim() ? layer.name.trim().slice(0, 60) : '궤적';
      const trajectoryId = newId('t_');
      run('INSERT INTO trajectories (id, version_id, view_id, name, color, source, points, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        trajectoryId, id, viewId, name, cleanColor(layer.color), layer.source === 'max' ? 'max' : 'manual', JSON.stringify(cleanPoints(layer.points ?? [])), access.user.id, now());
      ids.push(trajectoryId);
    }
  });
  return { ids };
});
