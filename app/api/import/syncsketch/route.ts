import { memberAccess, requireMember, requireUser } from '@/lib/access';
import { all, get, id as newId, now, run } from '@/lib/db';
import { body, fail, handler } from '@/lib/http';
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

function cleanPayload(input: unknown): SyncSketchPayload {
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
    canvas: canvas && num(canvas.width) && num(canvas.height) ? { width: canvas.width as number, height: canvas.height as number } : null,
    notes,
  };
}

export const POST = handler(async (request) => {
  const input = await body<{ workId?: string; versionId?: string; payload?: unknown }>(request);
  const version = get<{ id: string; work_id: string; project_id: string }>(
    'SELECT v.id, v.work_id, w.project_id FROM versions v JOIN works w ON w.id = v.work_id WHERE v.id = ? AND v.work_id = ?', input.versionId ?? '', input.workId ?? '')
    ?? fail(400, '가져올 작업과 버전을 골라 주세요.');
  await requireMember(version.project_id);
  const payload = cleanPayload(input.payload);
  const externalId = String(payload.item.id);
  const meta = JSON.stringify({ versionId: version.id, reviewId: payload.reviewId, url: payload.url });
  const label = payload.item.name ?? `항목 ${externalId}`;
  let link = get<{ id: string }>("SELECT id FROM sync_links WHERE source = 'syncsketch' AND external_id = ? AND project_id = ?", externalId, version.project_id);
  if (link) run('UPDATE sync_links SET work_id = ?, label = ?, meta = ? WHERE id = ?', version.work_id, label, meta, link.id);
  else {
    link = { id: newId('sl_') };
    run("INSERT INTO sync_links (id, project_id, work_id, source, external_id, label, meta, created_at) VALUES (?, ?, ?, 'syncsketch', ?, ?, ?, ?)",
      link.id, version.project_id, version.work_id, externalId, label, meta, now());
  }
  const result = await importSyncSketch(link.id, version.id, payload);
  return { ...result, reviewUrl: `/p/${version.project_id}/w/${version.work_id}` };
});
