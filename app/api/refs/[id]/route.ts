import { requireMember } from '@/lib/access';
import { all, db, get, id as newId, now, run } from '@/lib/db';
import { body, fail, handler } from '@/lib/http';
import { canEmbed, youtubeId } from '@/lib/youtube';
import { removeMedia, validatePoseFrame } from '@/lib/media';

type RefPatch = { versionId?: string | null; motionId?: string | null; frame?: number | null; title?: string; url?: string; start?: number | null; end?: number | null };
type RefRow = { project_id: string; work_id: string; kind: string; version_id: string | null; motion_id: string | null; frame: number | null };

function load(id: string) {
  return get<RefRow>('SELECT w.project_id, r.work_id, r.kind, r.version_id, r.motion_id, r.frame FROM refs r JOIN works w ON w.id = r.work_id WHERE r.id = ?', id) ?? fail(404, '레퍼런스를 찾을 수 없습니다.');
}

/** Edit a reference: title, link, loop range (YouTube/video), version (null = 공통) or motion segment (null = 작업 전체). */
export const PATCH = handler<{ id: string }>(async (request, { id }) => {
  const ref = load(id);
  await requireMember(ref.project_id);
  await applyPatch(id, ref, await body<RefPatch>(request));
});

/**
 * Duplicate a reference right after the original, then apply the given edits to the copy
 * (e.g. same YouTube clip with another loop range). Uploaded files are shared, not copied.
 */
export const POST = handler<{ id: string }>(async (request, { id }) => {
  const ref = load(id);
  await requireMember(ref.project_id);
  const input = await body<RefPatch>(request);
  const copyId = newId('r_');
  const order = all<{ id: string }>('SELECT id FROM refs WHERE work_id = ? ORDER BY sort, created_at', ref.work_id).map((row) => row.id);
  order.splice(order.indexOf(id) + 1, 0, copyId);
  db().exec('BEGIN');
  try {
    run(`INSERT INTO refs (id, work_id, motion_id, version_id, frame, kind, title, url, start_sec, end_sec, embeddable, sort, file_id, created_at)
      SELECT ?, work_id, motion_id, version_id, frame, kind, substr(title || ' (복사)', 1, 80), url, start_sec, end_sec, embeddable, 0, COALESCE(file_id, id), ? FROM refs WHERE id = ?`, copyId, now(), id);
    order.forEach((refId, index) => run('UPDATE refs SET sort = ? WHERE id = ?', index + 1, refId));
    db().exec('COMMIT');
  } catch (error) {
    db().exec('ROLLBACK');
    throw error;
  }
  try {
    await applyPatch(copyId, ref, input);
  } catch (error) {
    run('DELETE FROM refs WHERE id = ?', copyId);
    throw error;
  }
  return { id: copyId };
});

async function applyPatch(id: string, ref: RefRow, input: RefPatch) {
  const versionId = input.versionId === undefined ? ref.version_id : input.versionId || null;
  const motionId = input.motionId === undefined ? ref.motion_id : input.motionId || null;
  const frame = input.frame === undefined ? ref.frame : input.frame;
  if (input.versionId !== undefined && versionId && !get('SELECT 1 FROM versions WHERE id = ? AND work_id = ?', versionId, ref.work_id)) fail(400, '버전을 찾을 수 없습니다.');
  if (input.motionId !== undefined && motionId && !get('SELECT 1 FROM segments s JOIN versions v ON v.id = s.version_id WHERE v.work_id = ? AND s.motion_id = ?', ref.work_id, motionId)) fail(400, '구간을 찾을 수 없습니다.');
  validatePoseFrame(frame, versionId, motionId, ref.kind === 'image');
  if (input.title !== undefined) {
    const title = String(input.title).trim().slice(0, 80);
    if (!title) fail(400, '제목을 입력해 주세요.');
    run('UPDATE refs SET title = ? WHERE id = ?', title, id);
  }
  if (input.url !== undefined && (ref.kind === 'youtube' || ref.kind === 'link')) {
    const url = String(input.url).trim();
    if (!/^https?:\/\//i.test(url)) fail(400, 'http 또는 https 주소를 입력해 주세요.');
    const video = youtubeId(url);
    if (ref.kind === 'youtube' && !video) fail(400, '유튜브 주소를 입력해 주세요.');
    if (ref.kind === 'youtube') run('UPDATE refs SET url = ? WHERE id = ?', video, id);
    else run('UPDATE refs SET url = ?, kind = ?, embeddable = ? WHERE id = ?', video ?? url, video ? 'youtube' : 'link', video ? 1 : (await canEmbed(url)) ? 1 : 0, id);
  }
  if ((input.start !== undefined || input.end !== undefined) && (ref.kind === 'youtube' || ref.kind === 'video' || (input.url && youtubeId(String(input.url))))) {
    const s = Number(input.start);
    const start = input.start !== null && Number.isFinite(s) && s >= 0 ? s : 0;
    const e = Number(input.end);
    const end = input.end !== null && input.end !== undefined && Number.isFinite(e) && e > start ? e : null;
    run('UPDATE refs SET start_sec = ?, end_sec = ? WHERE id = ?', start, end, id);
  }
  if (input.versionId !== undefined || input.motionId !== undefined || input.frame !== undefined) {
    run('UPDATE refs SET version_id = ?, motion_id = ?, frame = ? WHERE id = ?', versionId, motionId, frame, id);
  }
}

export const DELETE = handler<{ id: string }>(async (_request, { id }) => {
  const ref = get<{ project_id: string; kind: string; file: string }>('SELECT w.project_id, r.kind, COALESCE(r.file_id, r.id) AS file FROM refs r JOIN works w ON w.id = r.work_id WHERE r.id = ?', id) ?? fail(404, '레퍼런스를 찾을 수 없습니다.');
  await requireMember(ref.project_id);
  run('DELETE FROM refs WHERE id = ?', id);
  // Duplicates share the uploaded file; remove it only when no copy still uses it.
  if (get('SELECT 1 FROM refs WHERE COALESCE(file_id, id) = ?', ref.file)) return;
  if (ref.kind === 'image') await removeMedia(`${ref.file}.img`);
  if (ref.kind === 'video') await removeMedia(`${ref.file}.vid`);
});
