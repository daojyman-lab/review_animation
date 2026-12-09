import { memberAccess, requireMember, requireUser } from '@/lib/access';
import { all, get, id as newId, now, run, tx } from '@/lib/db';
import { body, fail, handler, str } from '@/lib/http';
import { removeMedia } from '@/lib/media';
import { insertVersion } from '@/lib/new-version';
import { importSyncSketchVideo, type SyncSketchVideo } from '@/lib/sync/syncsketch-media';
import { listProjects } from '@/lib/projects';
import { importSyncSketch, type SyncSketchPayload } from '@/lib/sync/engine';

/** Where notes can go: the user's projects, works and versions, plus where this item went last time. */
export const GET = handler(async (request) => {
  const user = await requireUser();
  const { owned, invited } = listProjects(user);
  const projects = [...owned, ...invited].map((project) => ({
    id: project.id, name: project.name,
    works: all<{ id: string; name: string }>('SELECT id, name FROM works WHERE project_id = ? ORDER BY name', project.id).map((work) => ({
      ...work, versions: all<{ id: string; number: number }>('SELECT id, number FROM versions WHERE work_id = ? ORDER BY number', work.id),
    })),
  }));
  const item = new URL(request.url).searchParams.get('item');
  const last = item ? get<{ project_id: string; work_id: string; meta: string }>(
    "SELECT project_id, work_id, meta FROM sync_links WHERE source = 'syncsketch' AND external_id = ? ORDER BY last_sync_at DESC LIMIT 1", item) : undefined;
  const previous = last && memberAccess(user, last.project_id)
    ? { projectId: last.project_id, workId: last.work_id, versionId: (JSON.parse(last.meta) as { versionId?: string }).versionId ?? null } : null;
  return { projects, previous };
});

const text = (value: unknown, max: number) => typeof value === 'string' ? value.slice(0, max) : null;
const num = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : null;

type Cleaned = SyncSketchPayload & { reviewName: string | null; video: SyncSketchVideo & { fps: number | null } };

function cleanPayload(input: unknown): Cleaned {
  const raw = (input ?? {}) as Record<string, unknown>;
  const item = (raw.item ?? {}) as Record<string, unknown>;
  const canvas = (raw.canvas ?? null) as Record<string, unknown> | null;
  const itemId = num(item.id) ?? fail(400, '싱크스케치 항목 정보가 없습니다.');
  const notes = (Array.isArray(raw.notes) ? raw.notes : []).slice(0, 3000).map((value) => {
    const note = (value ?? {}) as Record<string, unknown>;
    const sketch = (note.sketch ?? null) as Record<string, unknown> | null;
    const box = (sketch?.box ?? null) as Record<string, unknown> | null;
    return {
      id: num(note.id) ?? 0,
      type: text(note.type, 20) ?? 'comment',
      frame: num(note.frame),
      text: text(note.text, 4000),
      created: text(note.created, 40) ?? undefined,
      parentId: num(note.parentId),
      author: text(note.author, 40) ?? '',
      sketch: sketch && typeof sketch.url === 'string' && box && [box.x, box.y, box.width, box.height].every((n) => num(n) !== null)
        ? { url: sketch.url.slice(0, 4000), box: { x: box.x as number, y: box.y as number, width: box.width as number, height: box.height as number } } : null,
    };
  }).filter((note) => note.id > 0);
  return {
    reviewId: text(raw.reviewId, 30), url: text(raw.url, 500) ?? '',
    item: { id: itemId, name: text(item.name, 200) ?? undefined, width: num(item.width) ?? undefined, height: num(item.height) ?? undefined, frames: num(item.frames) ?? undefined },
    reviewName: text(raw.reviewName, 80),
    video: {
      urls: (Array.isArray(item.video) ? item.video : []).filter((url): url is string => typeof url === 'string').slice(0, 4).map((url) => url.slice(0, 4000)),
      thumb: text(item.thumb, 4000),
      frames: num(item.frames), width: num(item.width), height: num(item.height), fps: num(item.fps),
    },
    canvas: canvas && num(canvas.width) && num(canvas.height) ? { width: canvas.width as number, height: canvas.height as number } : null,
    notes,
  };
}

type Target = { projectId?: string; newProjectName?: string; workId?: string; newWorkName?: string; versionId?: string };

export const POST = handler(async (request) => {
  const user = await requireUser();
  const input = await body<Target & { payload?: unknown }>(request);
  const payload = cleanPayload(input.payload);
  const newVersion = !input.versionId || input.versionId === '__new__' || !input.workId;

  // Check everything before creating anything.
  let projectId = input.projectId ?? null;
  if (projectId) {
    const access = await requireMember(projectId);
    if (newVersion && !access.canUpload) fail(403, '이 프로젝트에 영상을 올릴 권한이 없습니다.');
  } else if (!input.newProjectName?.trim()) fail(400, '프로젝트를 고르거나 새 프로젝트 이름을 적어 주세요.');
  let workId = input.workId ?? null;
  if (workId && (!projectId || !get('SELECT 1 FROM works WHERE id = ? AND project_id = ?', workId, projectId))) fail(400, '작업을 찾을 수 없습니다.');
  if (!workId && !input.newWorkName?.trim()) fail(400, '작업을 고르거나 새 작업 이름을 적어 주세요.');
  let versionId = newVersion ? null : input.versionId!;
  if (versionId && !get('SELECT 1 FROM versions WHERE id = ? AND work_id = ?', versionId, workId)) fail(400, '버전을 찾을 수 없습니다.');

  // Bring the video in first so a failed download leaves no empty project or work behind.
  const viewId = newId('vw_');
  const media = newVersion ? await importSyncSketchVideo(payload.video, viewId) : null;
  try {
    if (!projectId) {
      projectId = newId('p_');
      const id = projectId;
      tx(() => {
        run('INSERT INTO projects (id, name, owner_id, created_at) VALUES (?, ?, ?, ?)', id, str(input.newProjectName, '프로젝트 이름', 80), user.id, now());
        run("INSERT INTO members (project_id, email, role, can_upload, created_at) VALUES (?, ?, 'admin', 1, ?)", id, user.email, now());
      });
    }
    if (!workId) {
      workId = newId('w_');
      run('INSERT INTO works (id, project_id, folder_id, name, created_at) VALUES (?, ?, NULL, ?, ?)', workId, projectId, str(input.newWorkName, '작업 이름', 80), now());
    }
    if (media) versionId = insertVersion(workId, user.id, viewId, media).id;
  } catch (error) {
    if (media) await removeMedia(`${viewId}.mp4`, `${viewId}.jpg`);
    throw error;
  }

  const externalId = String(payload.item.id);
  const meta = JSON.stringify({ versionId, reviewId: payload.reviewId, url: payload.url });
  const label = payload.item.name ?? `항목 ${externalId}`;
  let link = get<{ id: string }>("SELECT id FROM sync_links WHERE source = 'syncsketch' AND external_id = ? AND project_id = ?", externalId, projectId);
  if (link) run('UPDATE sync_links SET work_id = ?, label = ?, meta = ? WHERE id = ?', workId, label, meta, link.id);
  else {
    link = { id: newId('sl_') };
    run("INSERT INTO sync_links (id, project_id, work_id, source, external_id, label, meta, created_at) VALUES (?, ?, ?, 'syncsketch', ?, ?, ?, ?)",
      link.id, projectId, workId, externalId, label, meta, now());
  }
  const result = await importSyncSketch(link.id, versionId!, payload);
  const fps = payload.video.fps;
  return { ...result, videoImported: !!media, fpsWarning: media && fps && Math.round(fps) !== 30 ? fps : null, reviewUrl: `/p/${projectId}/w/${workId}` };
});
