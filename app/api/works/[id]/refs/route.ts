import { requireMember } from '@/lib/access';
import { all, db, get, id as newId, now, run } from '@/lib/db';
import { body, fail, handler } from '@/lib/http';
import { saveBlob, saveUpload, validatePoseFrame } from '@/lib/media';
import { canEmbed, youtubeId } from '@/lib/youtube';

export const POST = handler<{ id: string }>(async (request, { id }) => {
  const work = get<{ project_id: string }>('SELECT project_id FROM works WHERE id = ?', id) ?? fail(404, '작업을 찾을 수 없습니다.');
  await requireMember(work.project_id);
  const form = await request.formData();
  const motionId = String(form.get('motionId') ?? '') || null;
  if (motionId && !get('SELECT 1 FROM segments s JOIN versions v ON v.id = s.version_id WHERE v.work_id = ? AND s.motion_id = ?', id, motionId)) fail(400, '구간을 찾을 수 없습니다.');
  const versionId = String(form.get('versionId') ?? '') || null;
  if (versionId && !get('SELECT 1 FROM versions WHERE id = ? AND work_id = ?', versionId, id)) fail(400, '버전을 찾을 수 없습니다.');
  const refId = newId('r_');
  const file = form.get('file');
  const rawFrame = form.get('frame');
  const frame = rawFrame === null ? null : typeof rawFrame === 'string' && /^\d+$/.test(rawFrame) ? Number(rawFrame) : NaN;
  const video = file instanceof File && (/^video\//.test(file.type) || /\.(mp4|m4v|mov|webm)$/i.test(file.name));
  validatePoseFrame(frame, versionId, motionId, file instanceof File && file.size > 0 && !video);
  let kind: 'youtube' | 'image' | 'video' | 'link';
  let url = '';
  let title = String(form.get('title') ?? '').trim().slice(0, 80);
  let start: number | null = null;
  let end: number | null = null;
  const readRange = () => {
    const s = Number(form.get('start'));
    const e = Number(form.get('end'));
    start = Number.isFinite(s) && s >= 0 ? s : 0;
    end = Number.isFinite(e) && e > start ? e : null;
  };
  if (video && file.size > 0) {
    if (file.size > 1_000_000_000) fail(400, '영상은 1GB 이하로 올려 주세요.');
    const type = /^video\/(mp4|webm|quicktime|x-m4v)$/.test(file.type) ? file.type
      : /\.webm$/i.test(file.name) ? 'video/webm' : /\.mov$/i.test(file.name) ? 'video/quicktime' : 'video/mp4';
    await saveUpload(file, `${refId}.vid`);
    kind = 'video';
    url = type;
    title ||= file.name.replace(/\.[^.]+$/, '');
    readRange();
  } else if (file instanceof File && file.size > 0) {
    if (!/^image\/(png|jpeg|gif|webp)$/.test(file.type)) fail(400, 'PNG, JPG, GIF, WEBP 이미지만 올릴 수 있습니다.');
    if (file.size > 20_000_000) fail(400, '이미지는 20MB 이하로 올려 주세요.');
    await saveBlob(file, `${refId}.img`);
    kind = 'image';
    url = file.type;
    title ||= file.name.replace(/\.[^.]+$/, '');
  } else {
    url = String(form.get('url') ?? '').trim();
    if (!/^https?:\/\//i.test(url)) fail(400, 'http 또는 https 주소를 입력해 주세요.');
    const video = youtubeId(url);
    kind = video ? 'youtube' : 'link';
    if (video) {
      url = video;
      readRange();
    }
    title ||= kind === 'youtube' ? '유튜브 레퍼런스' : new URL(url).hostname;
  }
  const embeddable = kind === 'link' ? await canEmbed(url) : true;
  run('INSERT INTO refs (id, work_id, motion_id, version_id, frame, kind, title, url, start_sec, end_sec, embeddable, sort, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, (SELECT COALESCE(MAX(sort), 0) + 1 FROM refs WHERE work_id = ?), ?)',
    refId, id, motionId, versionId, frame, kind, title, url, start, end, embeddable ? 1 : 0, id, now());
  return { id: refId };
});

/** Save a new order (drag to reorder). `ids` lists this work's references in display order. */
export const PUT = handler<{ id: string }>(async (request, { id }) => {
  const work = get<{ project_id: string }>('SELECT project_id FROM works WHERE id = ?', id) ?? fail(404, '작업을 찾을 수 없습니다.');
  await requireMember(work.project_id);
  const input = await body<{ ids?: unknown }>(request);
  if (!Array.isArray(input.ids) || !input.ids.every((value) => typeof value === 'string')) fail(400, '순서를 확인해 주세요.');
  const ids = input.ids as string[];
  const existing = all<{ id: string }>('SELECT id FROM refs WHERE work_id = ? ORDER BY sort, created_at', id).map((row) => row.id);
  // Keep any reference the client did not know about (added meanwhile) after the listed ones.
  const order = [...ids.filter((refId) => existing.includes(refId)), ...existing.filter((refId) => !ids.includes(refId))];
  db().exec('BEGIN');
  try {
    order.forEach((refId, index) => run('UPDATE refs SET sort = ? WHERE id = ?', index + 1, refId));
    db().exec('COMMIT');
  } catch (error) {
    db().exec('ROLLBACK');
    throw error;
  }
});
