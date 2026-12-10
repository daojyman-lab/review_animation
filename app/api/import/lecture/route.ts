import { requireMember, requireUser } from '@/lib/access';
import { all } from '@/lib/db';
import { body, fail, handler } from '@/lib/http';
import { listProjects } from '@/lib/projects';
import { guessWork, importedKeys, importLecture, rememberedTarget, stagedLecture } from '@/lib/sync/lecture';

/** The staged lecture lines plus where they can go, with a guess from the .max file name. */
export const GET = handler(async (request) => {
  const user = await requireUser();
  const stageId = new URL(request.url).searchParams.get('id') ?? '';
  const payload = stagedLecture(stageId) ?? fail(404, '수업 피드백을 찾을 수 없습니다. 30분이 지났다면 fcsub에서 --review-push로 다시 보내 주세요.');
  const { owned, invited } = listProjects(user);
  const projects = [...owned, ...invited].map((project) => ({
    id: project.id, name: project.name,
    works: all<{ id: string; name: string }>('SELECT id, name FROM works WHERE project_id = ? ORDER BY name', project.id).map((work) => ({
      ...work,
      versions: all<{ id: string; number: number; frame_count: number | null }>(
        `SELECT v.id, v.number, (SELECT frame_count FROM views WHERE version_id = v.id AND is_primary = 1) AS frame_count
         FROM versions v WHERE v.work_id = ? ORDER BY v.number`, work.id)
        .map((v) => ({ id: v.id, number: v.number, frameCount: v.frame_count ?? 0, imported: importedKeys(v.id, payload.video) })),
    })),
  }));
  const remembered = rememberedTarget(payload.maxFile);
  let guess: { projectId: string; workId: string; offset: number; remembered: boolean } | null = null;
  const rememberedProject = remembered && projects.find((p) => p.id === remembered.projectId && p.works.some((w) => w.id === remembered.workId));
  if (remembered && rememberedProject) guess = { ...remembered, remembered: true };
  else {
    for (const project of projects) {
      const work = guessWork(payload.maxFile, project.works);
      if (work) { guess = { projectId: project.id, workId: work.id, offset: 0, remembered: false }; break; }
    }
  }
  return { payload, projects, guess };
});

export const POST = handler(async (request) => {
  const input = await body<{ id?: string; projectId?: string; workId?: string; versionId?: string; offset?: number; keys?: unknown }>(request);
  const payload = stagedLecture(input.id ?? '') ?? fail(404, '수업 피드백을 찾을 수 없습니다. fcsub에서 --review-push로 다시 보내 주세요.');
  if (!input.projectId || !input.workId || !input.versionId) fail(400, '붙일 작업과 버전을 골라 주세요.');
  await requireMember(input.projectId!);
  const keys = Array.isArray(input.keys) ? input.keys.filter((key): key is string => typeof key === 'string') : null;
  if (keys && keys.length === 0) fail(400, '가져올 피드백을 하나 이상 골라 주세요.');
  const result = importLecture(payload, {
    projectId: input.projectId!, workId: input.workId!, versionId: input.versionId!, offset: Number(input.offset) || 0, keys,
  });
  const number = all<{ number: number }>('SELECT number FROM versions WHERE id = ?', input.versionId)[0]?.number;
  return { ...result, reviewUrl: `/p/${input.projectId}/w/${input.workId}${number ? `?v=${number}` : ''}` };
});
