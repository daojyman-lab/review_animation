import { memberAccess, requireMember, requireUser } from '@/lib/access';
import { all, get, id as newId, now, run, tx } from '@/lib/db';
import { body, fail, handler, str } from '@/lib/http';
import { removeMedia } from '@/lib/media';
import { insertExtraView, insertVersion } from '@/lib/new-version';
import { queueReviewCopies } from '@/lib/review-copy';
import { importSyncSketchVideo, type SyncSketchVideo } from '@/lib/sync/syncsketch-media';
import { listProjects } from '@/lib/projects';
import { importSyncSketch, type SyncSketchPayload } from '@/lib/sync/engine';

type Destination = { id: string; projectId: string; workId: string; versionId: string; viewId: string | null };

// One item may have been sent to several projects or versions. Only restore a camera
// when it still belongs to that exact version.
function destinations(item: string) {
  return all<Destination>(`SELECT l.id, l.project_id projectId, l.work_id workId, v.id versionId, c.id viewId
    FROM sync_links l JOIN versions v ON v.work_id = l.work_id AND v.id = json_extract(l.meta, '$.versionId')
    LEFT JOIN views c ON c.version_id = v.id AND c.id = json_extract(l.meta, '$.viewId')
    WHERE l.source = 'syncsketch' AND l.external_id = ? ORDER BY l.last_sync_at DESC, l.created_at DESC`, item);
}

export const GET = handler(async (request) => {
  const user = await requireUser();
  const { owned, invited } = listProjects(user);
  const item = new URL(request.url).searchParams.get('item');
  const links = item ? destinations(item) : [];
  const projects = [...owned, ...invited].map((project) => ({
    id: project.id, name: project.name, canUpload: !!memberAccess(user, project.id)?.canUpload,
    works: all<{ id: string; name: string }>('SELECT id, name FROM works WHERE project_id = ? ORDER BY name', project.id).map((work) => {
      const cameras = all<{ id: string; name: string; versionId: string; offset: number }>(
        `SELECT c.id, c.name, c.version_id versionId, c.frame_offset offset FROM views c JOIN versions v ON c.version_id = v.id
         WHERE v.work_id = ? ORDER BY c.is_primary DESC, c.sort`, work.id);
      return { ...work, versions: all<{ id: string; number: number }>('SELECT id, number FROM versions WHERE work_id = ? ORDER BY number', work.id)
        .map((v) => ({ ...v, views: cameras.filter((c) => c.versionId === v.id), linkedViewId: links.find((dest) => dest.versionId === v.id)?.viewId ?? null })) };
    }),
  }));
  const previous = links.find((link) => projects.some((p) => p.id === link.projectId)) ?? null;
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

type Target = { projectId?: string; newProjectName?: string; workId?: string; newWorkName?: string; versionId?: string;
  newView?: { name: string; offset?: number } };

export const POST = handler(async (request) => {
  const user = await requireUser();
  const input = await body<Target & { payload?: unknown }>(request);
  const payload = cleanPayload(input.payload);
  const newVersion = !input.versionId || input.versionId === '__new__' || !input.workId;
  const externalId = String(payload.item.id);
  const addView = input.newView !== undefined;
  if (addView && (newVersion || !input.projectId)) fail(400, '시점을 추가할 기존 버전을 선택해 주세요.');
  const name = addView ? str(input.newView?.name, '시점 이름', 40) : '';
  const offset = input.newView?.offset ?? 0;
  if (!Number.isInteger(offset) || offset < 0 || offset > 1800) fail(400, '시작 프레임은 0~1800 사이의 정수로 입력해 주세요.');

  // Check everything before creating anything.
  let projectId = input.projectId ?? null;
  if (projectId) {
    const access = await requireMember(projectId);
    if ((newVersion || addView) && !access.canUpload) fail(403, '이 프로젝트에 영상을 올릴 권한이 없습니다.');
  } else if (!input.newProjectName?.trim()) fail(400, '프로젝트를 고르거나 새 프로젝트 이름을 적어 주세요.');
  let workId = input.workId ?? null;
  if (workId && (!projectId || !get('SELECT 1 FROM works WHERE id = ? AND project_id = ?', workId, projectId))) fail(400, '작업을 찾을 수 없습니다.');
  if (!workId && !input.newWorkName?.trim()) fail(400, '작업을 고르거나 새 작업 이름을 적어 주세요.');
  let versionId = newVersion ? null : input.versionId!;
  if (versionId && !get('SELECT 1 FROM versions WHERE id = ? AND work_id = ?', versionId, workId)) fail(400, '버전을 찾을 수 없습니다.');

  function checkCamera() {
    const link = destinations(externalId).find((dest) => dest.versionId === versionId && dest.projectId === projectId);
    if (addView && link?.viewId) fail(409, '이미 이 버전에 추가된 영상입니다. 피드백만 가져오세요.');
    if (addView && get('SELECT 1 FROM views WHERE version_id = ? AND name = ? COLLATE NOCASE', versionId, name)) {
      fail(409, '이 버전에 같은 이름의 시점이 있습니다. 다른 이름을 입력해 주세요.');
    }
    return link;
  }
  if (addView) checkCamera();

  // Bring the video in first so a failed download leaves no empty project or work behind.
  const viewId = newId('vw_');
  const media = newVersion || addView ? await importSyncSketchVideo(payload.video, viewId) : null;
  let destination;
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
    if (newVersion && media) versionId = insertVersion(workId, user.id, viewId, media).id;
    // Check again after the download. A concurrent import must not append a second camera.
    destination = tx(() => {
      const version = get<{ number: number }>('SELECT number FROM versions WHERE id = ? AND work_id = ?', versionId, workId)
        ?? fail(404, '대상 버전을 찾을 수 없습니다.');
      const existing = checkCamera();
      if (addView && media) {
        if (!memberAccess(user, projectId!)?.canUpload) fail(403, '시점을 추가할 권한이 없습니다.');
        insertExtraView(versionId!, viewId, media, name, offset);
      }
      // Remember imported main videos too, so they cannot be added again as a second angle.
      const cameraId = media ? viewId : existing?.viewId ?? null;
      const meta = JSON.stringify({ versionId, viewId: cameraId, reviewId: payload.reviewId, url: payload.url });
      const label = payload.item.name ?? `항목 ${externalId}`;
      const linkId = existing?.id ?? newId('sl_');
      if (existing) run('UPDATE sync_links SET label = ?, meta = ? WHERE id = ?', label, meta, linkId);
      else run("INSERT INTO sync_links (id, project_id, work_id, source, external_id, label, meta, created_at) VALUES (?, ?, ?, 'syncsketch', ?, ?, ?, ?)",
        linkId, projectId, workId, externalId, label, meta, now());
      const camera = cameraId ? get<{ id: string; name: string; offset: number; frameCount: number }>(
        'SELECT id, name, frame_offset offset, frame_count frameCount FROM views WHERE id = ? AND version_id = ? AND is_primary = 0', cameraId, versionId) : null;
      return { linkId, camera, number: version.number };
    });
  } catch (error) {
    if (media) await removeMedia(`${viewId}.mp4`, `${viewId}.jpg`);
    throw error;
  }
  if (media) queueReviewCopies();

  const { linkId, camera, number } = destination;
  const result = await importSyncSketch(linkId, versionId!, payload, camera);
  const fps = payload.video.fps;
  const reviewUrl = `/p/${projectId}/w/${workId}?v=${number}` + (camera ? `&view=${camera.id}&f=${camera.offset}` : '');
  return { ...result, videoImported: !!media, versionNumber: number, viewName: camera?.name ?? null,
    fpsWarning: media && fps && Math.round(fps) !== 30 ? fps : null, reviewUrl };
});
