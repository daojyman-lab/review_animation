import { requireMember } from '@/lib/access';
import { get, run } from '@/lib/db';
import { body, fail, handler } from '@/lib/http';
import { cleanColor, cleanPoints } from '@/lib/trajectory';

function row(id: string) {
  return get<{ project_id: string }>('SELECT w.project_id FROM trajectories t JOIN versions v ON v.id = t.version_id JOIN works w ON w.id = v.work_id WHERE t.id = ?', id)
    ?? fail(404, '궤적을 찾을 수 없습니다.');
}

export const PATCH = handler<{ id: string }>(async (request, { id }) => {
  await requireMember(row(id).project_id);
  const input = await body<{ name?: string; color?: string; points?: unknown }>(request);
  if (typeof input.name === 'string' && input.name.trim()) run('UPDATE trajectories SET name = ? WHERE id = ?', input.name.trim().slice(0, 60), id);
  if (input.color !== undefined) run('UPDATE trajectories SET color = ? WHERE id = ?', cleanColor(input.color), id);
  if (input.points !== undefined) run('UPDATE trajectories SET points = ? WHERE id = ?', JSON.stringify(cleanPoints(input.points)), id);
});

export const DELETE = handler<{ id: string }>(async (_request, { id }) => {
  await requireMember(row(id).project_id);
  run('DELETE FROM trajectories WHERE id = ?', id);
});
