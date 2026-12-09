import { requireAdmin, requireMember } from '@/lib/access';
import { run } from '@/lib/db';
import { body, handler, str } from '@/lib/http';
import { projectOverview } from '@/lib/projects';

export const GET = handler<{ id: string }>(async (_request, { id }) => projectOverview(await requireMember(id)));

export const PATCH = handler<{ id: string }>(async (request, { id }) => {
  await requireAdmin(id);
  const input = await body<{ name?: string; allowExternalFeedback?: boolean; allowOldVersions?: boolean; showTeamFeedback?: boolean }>(request);
  if (input.name !== undefined) run('UPDATE projects SET name = ? WHERE id = ?', str(input.name, '프로젝트 이름', 80), id);
  const flags: [keyof typeof input, string][] = [['allowExternalFeedback', 'allow_external_feedback'], ['allowOldVersions', 'allow_old_versions'], ['showTeamFeedback', 'show_team_feedback']];
  for (const [key, column] of flags) {
    if (typeof input[key] === 'boolean') run(`UPDATE projects SET ${column} = ? WHERE id = ?`, input[key] ? 1 : 0, id);
  }
});

export const DELETE = handler<{ id: string }>(async (_request, { id }) => {
  const access = await requireAdmin(id);
  run('DELETE FROM projects WHERE id = ? AND owner_id = ?', id, access.user.id);
});
