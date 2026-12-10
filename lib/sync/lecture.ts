/**
 * Lecture feedback from fcsub (the class-recording editor). fcsub posts the feedback lines it
 * found in a recording to the stage endpoint, then opens /import/lecture?id=… in the browser.
 * Nothing is written to the database until a signed-in member picks a version and confirms.
 *
 * Staged drafts live only in this server's memory for STAGE_TTL_MS.
 */
import { randomBytes } from 'node:crypto';
import { all, get, id as newId, now, run, tx } from '../db';
import { fail } from '../http';

export type LectureItem = {
  key: string;
  /** Seconds into the recording. */
  t: number;
  pose: string;
  text: string;
  emph: boolean;
  /** 3ds Max timeline frame read off the screen, if any. */
  frame: number | null;
  frameEnd: number | null;
};

export type LecturePayload = {
  video: string;
  /** ISO local time the recording started, from the file name (e.g. 2026-12-08T17:02:45). */
  recordedAt: string | null;
  /** The .max file name seen in the 3ds Max title bar most often. */
  maxFile: string | null;
  items: LectureItem[];
};

const STAGE_TTL_MS = 30 * 60 * 1000;
const MAX_ITEMS = 1000;

const text = (value: unknown, max: number) => typeof value === 'string' ? value.trim().slice(0, max) : '';
const num = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : null;
const int = (value: unknown) => { const n = num(value); return n === null ? null : Math.round(n); };

export function cleanLecturePayload(input: unknown): LecturePayload {
  const raw = (input ?? {}) as Record<string, unknown>;
  const video = text(raw.video, 300) || fail(400, '수업 영상 이름이 없습니다.');
  const list = Array.isArray(raw.items) ? raw.items : fail(400, '피드백 목록이 없습니다.');
  const items = list.slice(0, MAX_ITEMS).map((value, index) => {
    const item = (value ?? {}) as Record<string, unknown>;
    const frame = int(item.frame);
    const frameEnd = int(item.frameEnd);
    return {
      key: text(item.key, 200) || `${index}`,
      t: Math.max(0, num(item.t) ?? 0),
      pose: text(item.pose, 200),
      text: text(item.text, 1000),
      emph: item.emph === true,
      frame: frame !== null && frame >= 0 ? frame : null,
      frameEnd: frameEnd !== null && frameEnd >= 0 ? frameEnd : null,
    };
  }).filter((item) => item.text || item.pose);
  if (items.length === 0) fail(400, '가져올 피드백이 없습니다.');
  const recordedAt = text(raw.recordedAt, 40);
  return { video, recordedAt: recordedAt && Number.isFinite(Date.parse(recordedAt)) ? recordedAt : null, maxFile: text(raw.maxFile, 200) || null, items };
}

type Staged = { payload: LecturePayload; expires: number };
const globalStore = globalThis as unknown as { __lectureStage?: Map<string, Staged> };
const store = () => (globalStore.__lectureStage ??= new Map());

export function stageLecture(payload: LecturePayload): string {
  const map = store();
  const time = Date.now();
  for (const [key, value] of map) if (value.expires < time) map.delete(key);
  if (map.size > 50) map.delete(map.keys().next().value!);
  const stageId = randomBytes(12).toString('base64url');
  map.set(stageId, { payload, expires: time + STAGE_TTL_MS });
  return stageId;
}

export function stagedLecture(stageId: string): LecturePayload | null {
  const staged = store().get(stageId);
  if (!staged || staged.expires < Date.now()) return null;
  return staged.payload;
}

/** "jump_attack_v03.max" → "jumpattack": drop folders, extension, version suffix, spacing. */
export function normalizeName(name: string): string {
  return name.split(/[\\/]/).pop()!.replace(/\.max$/i, '').replace(/[\s_\-.]*(v|ver|version)?\d+$/i, '')
    .toLowerCase().replace(/[\s_\-.()[\]]+/g, '');
}

/** The work whose name best matches a .max file name, or null. */
export function guessWork<W extends { id: string; name: string }>(maxFile: string | null, works: W[]): W | null {
  if (!maxFile) return null;
  const file = normalizeName(maxFile);
  if (!file) return null;
  let best: { work: W; score: number } | null = null;
  for (const work of works) {
    const name = normalizeName(work.name);
    if (!name) continue;
    const score = name === file ? 3 : file.includes(name) || name.includes(file) ? 2 * Math.min(name.length, file.length) / Math.max(name.length, file.length) : 0;
    if (score > 0 && (!best || score > best.score)) best = { work, score };
  }
  return best?.work ?? null;
}

/** Where this .max file went last time (remembered per normalized file name). */
export function rememberedTarget(maxFile: string | null): { projectId: string; workId: string; offset: number } | null {
  if (!maxFile) return null;
  const row = get<{ project_id: string; work_id: string; meta: string }>(
    "SELECT project_id, work_id, meta FROM sync_links WHERE source = 'fcsub' AND external_id = ? ORDER BY last_sync_at DESC LIMIT 1", normalizeName(maxFile));
  if (!row) return null;
  const meta = JSON.parse(row.meta) as { offset?: number };
  return { projectId: row.project_id, workId: row.work_id, offset: meta.offset ?? 0 };
}

const two = (n: number) => String(n).padStart(2, '0');

export function clock(seconds: number): string {
  const s = Math.floor(seconds);
  const h = Math.floor(s / 3600);
  return h ? `${h}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}` : `${two(Math.floor(s / 60))}:${two(s % 60)}`;
}

/** "[수업 12/08 06:55] 슬라이딩 포즈 — 상체가 하체 라인을 못 따라감" */
export function feedbackText(payload: LecturePayload, item: LectureItem): string {
  const date = payload.recordedAt ? payload.recordedAt.slice(5, 10).replace('-', '/') : '';
  const head = `[수업${date ? ` ${date}` : ''} ${clock(item.t)}]`;
  const body = item.pose && item.text ? `${item.pose} — ${item.text}` : item.text || item.pose;
  return `${item.emph ? '★ ' : ''}${head} ${body}`;
}

export function versionFrame(item: LectureItem, offset: number, frameCount: number): number | null {
  if (item.frame === null) return null;
  const frame = item.frame - offset;
  return Math.min(Math.max(0, frame), Math.max(0, frameCount - 1));
}

export type LectureTarget = { projectId: string; workId: string; versionId: string; offset: number; keys: string[] | null };

/** Adds the chosen lines to a version as frame comments. A line already imported to that version is skipped. */
export function importLecture(payload: LecturePayload, target: LectureTarget) {
  const version = get<{ id: string; frame_count: number | null }>(
    `SELECT v.id, (SELECT frame_count FROM views WHERE version_id = v.id AND is_primary = 1) AS frame_count
     FROM versions v JOIN works w ON w.id = v.work_id WHERE v.id = ? AND w.id = ? AND w.project_id = ?`,
    target.versionId, target.workId, target.projectId) ?? fail(400, '버전을 찾을 수 없습니다.');
  const offset = Number.isFinite(target.offset) ? Math.round(target.offset) : 0;
  const chosen = target.keys ? new Set(target.keys) : null;
  const items = payload.items.filter((item) => !chosen || chosen.has(item.key));
  const started = payload.recordedAt ? Date.parse(payload.recordedAt) : NaN;
  let added = 0;
  let duplicate = 0;
  tx(() => {
    for (const item of items) {
      const externalId = `${version.id}|${payload.video}|${item.key}`;
      if (get('SELECT 1 FROM sync_imports WHERE source = ? AND external_id = ?', 'fcsub', externalId)) { duplicate++; continue; }
      const frame = versionFrame(item, offset, version.frame_count ?? 0);
      const motion = frame === null ? undefined : get<{ motion_id: string }>(
        'SELECT motion_id FROM segments WHERE version_id = ? AND start_frame <= ? AND end_frame >= ? ORDER BY start_frame LIMIT 1', version.id, frame, frame);
      const feedbackId = newId('fb_');
      run(`INSERT INTO feedback (id, version_id, view_id, frame, motion_id, parent_id, text, strokes, author_id, guest_name, source, created_at)
           VALUES (?, ?, NULL, ?, ?, NULL, ?, '[]', NULL, '수업', 'fcsub', ?)`,
      feedbackId, version.id, frame, motion?.motion_id ?? null, feedbackText(payload, item).slice(0, 4000),
      Number.isFinite(started) ? started + Math.round(item.t * 1000) : now());
      run('INSERT INTO sync_imports (source, external_id, link_id, feedback_id, text, created_at) VALUES (?, ?, NULL, ?, ?, ?)',
        'fcsub', externalId, feedbackId, item.text, now());
      added++;
    }
    if (payload.maxFile) {
      const externalId = normalizeName(payload.maxFile);
      const meta = JSON.stringify({ offset, maxFile: payload.maxFile });
      const link = get<{ id: string }>("SELECT id FROM sync_links WHERE source = 'fcsub' AND external_id = ? AND project_id = ?", externalId, target.projectId);
      if (link) run('UPDATE sync_links SET work_id = ?, label = ?, meta = ?, imported = imported + ?, last_sync_at = ? WHERE id = ?',
        target.workId, payload.maxFile, meta, added, now(), link.id);
      else run("INSERT INTO sync_links (id, project_id, work_id, source, external_id, label, meta, imported, last_sync_at, created_at) VALUES (?, ?, ?, 'fcsub', ?, ?, ?, ?, ?, ?)",
        newId('sl_'), target.projectId, target.workId, externalId, payload.maxFile, meta, added, now(), now());
    }
  });
  return { added, duplicate };
}

/** Lines of this recording already on a version, so the page can say so. */
export function importedKeys(versionId: string, video: string): string[] {
  const prefix = `${versionId}|${video}|`;
  return all<{ external_id: string }>("SELECT external_id FROM sync_imports WHERE source = 'fcsub' AND substr(external_id, 1, ?) = ?", prefix.length, prefix)
    .map((row) => row.external_id.slice(prefix.length));
}
