import { requireMember } from '@/lib/access';
import { get, run } from '@/lib/db';
import { body, fail, handler } from '@/lib/http';
import { canEmbed, youtubeId } from '@/lib/youtube';
import { removeMedia } from '@/lib/media';

/** Edit a reference: title, link, loop range (YouTube/video), version (null = 공통) or motion segment (null = 작업 전체). */
export const PATCH = handler<{ id: string }>(async (request, { id }) => {
  const ref = get<{ project_id: string; work_id: string; kind: string }>('SELECT w.project_id, r.work_id, r.kind FROM refs r JOIN works w ON w.id = r.work_id WHERE r.id = ?', id) ?? fail(404, '레퍼런스를 찾을 수 없습니다.');
  await requireMember(ref.project_id);
  const input = await body<{ versionId?: string | null; motionId?: string | null; title?: string; url?: string; start?: number | null; end?: number | null }>(request);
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
  if (input.versionId !== undefined) {
    const versionId = input.versionId || null;
    if (versionId && !get('SELECT 1 FROM versions WHERE id = ? AND work_id = ?', versionId, ref.work_id)) fail(400, '버전을 찾을 수 없습니다.');
    run('UPDATE refs SET version_id = ? WHERE id = ?', versionId, id);
  }
  if (input.motionId !== undefined) {
    const motionId = input.motionId || null;
    if (motionId && !get('SELECT 1 FROM segments s JOIN versions v ON v.id = s.version_id WHERE v.work_id = ? AND s.motion_id = ?', ref.work_id, motionId)) fail(400, '구간을 찾을 수 없습니다.');
    run('UPDATE refs SET motion_id = ? WHERE id = ?', motionId, id);
  }
});

export const DELETE = handler<{ id: string }>(async (_request, { id }) => {
  const ref = get<{ project_id: string; kind: string }>('SELECT w.project_id, r.kind FROM refs r JOIN works w ON w.id = r.work_id WHERE r.id = ?', id) ?? fail(404, '레퍼런스를 찾을 수 없습니다.');
  await requireMember(ref.project_id);
  run('DELETE FROM refs WHERE id = ?', id);
  if (ref.kind === 'image') await removeMedia(`${id}.img`);
  if (ref.kind === 'video') await removeMedia(`${id}.vid`);
});
