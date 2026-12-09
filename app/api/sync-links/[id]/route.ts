import { requireAdmin } from '@/lib/access';
import { get, run } from '@/lib/db';
import { body, fail, handler } from '@/lib/http';
import { syncLink } from '@/lib/sync/engine';
import { integrationView } from '@/lib/sync/settings';

function linkProject(id: string) {
  return get<{ project_id: string }>('SELECT project_id FROM sync_links WHERE id = ?', id) ?? fail(404, '연결을 찾을 수 없습니다.');
}

export const POST = handler<{ id: string }>(async (_request, { id }) => {
  const link = linkProject(id);
  await requireAdmin(link.project_id);
  const result = await syncLink(id);
  return { result, view: integrationView(link.project_id) };
});

export const PATCH = handler<{ id: string }>(async (request, { id }) => {
  const link = linkProject(id);
  await requireAdmin(link.project_id);
  const input = await body<{ workId?: string | null }>(request);
  if (input.workId !== undefined) {
    if (input.workId && !get('SELECT 1 FROM works WHERE id = ? AND project_id = ?', input.workId, link.project_id)) fail(400, '작업을 찾을 수 없습니다.');
    run('UPDATE sync_links SET work_id = ? WHERE id = ?', input.workId || null, id);
  }
  return integrationView(link.project_id);
});

/** Stop importing. Feedback already brought in stays. */
export const DELETE = handler<{ id: string }>(async (_request, { id }) => {
  const link = linkProject(id);
  await requireAdmin(link.project_id);
  run('DELETE FROM sync_links WHERE id = ?', id);
  return integrationView(link.project_id);
});
