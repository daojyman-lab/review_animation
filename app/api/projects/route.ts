import { requireUser } from '@/lib/access';
import { id, now, run, tx } from '@/lib/db';
import { body, handler, str } from '@/lib/http';
import { listProjects } from '@/lib/projects';

export const GET = handler(async () => listProjects(await requireUser()));

export const POST = handler(async (request) => {
  const user = await requireUser();
  const input = await body<{ name?: string }>(request);
  const name = str(input.name, '프로젝트 이름', 80);
  const projectId = id('p_');
  tx(() => {
    run('INSERT INTO projects (id, name, owner_id, created_at) VALUES (?, ?, ?, ?)', projectId, name, user.id, now());
    run("INSERT INTO members (project_id, email, role, can_upload, created_at) VALUES (?, ?, 'admin', 1, ?)", projectId, user.email, now());
  });
  return { id: projectId };
});
