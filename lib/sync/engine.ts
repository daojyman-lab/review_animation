/**
 * One-way import of outside feedback into the app. Each "link" ties a SyncSketch review or
 * a Discord channel to a work (or, for Discord, to the whole project with works matched by
 * name). Every imported note is remembered in sync_imports so re-syncing never duplicates.
 */
import { all, get, id as newId, now, run } from '../db';
import * as discord from './discord';
import { writeFile } from 'node:fs/promises';
import { mediaPath } from '../media';
import { cleanDiscordText, matchWorkByName, parseFrameRef, type Stroke } from './parse';

export type SyncSource = 'syncsketch' | 'discord';

export type IntegrationRow = { project_id: string; discord_token: string | null; discord_bot: string | null };
export type LinkRow = { id: string; project_id: string; work_id: string | null; source: SyncSource; external_id: string; label: string; cursor: string | null;
  meta: string; imported: number; last_sync_at: number | null; last_error: string | null; created_at: number };

export type SyncResult = { linkId: string; added: number; skipped: number; error: string | null };

export function integration(projectId: string): IntegrationRow | undefined {
  return get<IntegrationRow>('SELECT * FROM integrations WHERE project_id = ?', projectId);
}

type VersionInfo = { id: string; number: number; frameCount: number };

function versionsOf(workId: string): VersionInfo[] {
  return all<{ id: string; number: number; frame_count: number | null }>(
    `SELECT v.id, v.number, (SELECT frame_count FROM views WHERE version_id = v.id AND is_primary = 1) AS frame_count
     FROM versions v WHERE v.work_id = ? ORDER BY v.number`, workId).map((row) => ({ id: row.id, number: row.number, frameCount: row.frame_count ?? 0 }));
}

/** The version a note is about: the one it names, else the latest. */
function pickVersion(versions: VersionInfo[], number: number | null): VersionInfo | null {
  if (versions.length === 0) return null;
  return (number !== null ? versions.find((version) => version.number === number) : undefined) ?? versions[versions.length - 1];
}

function clampFrame(frame: number | null, version: Pick<VersionInfo, 'frameCount'>): number | null {
  if (frame === null || !Number.isFinite(frame)) return null;
  const last = Math.max(0, version.frameCount - 1);
  return Math.min(Math.max(0, Math.round(frame)), version.frameCount > 0 ? last : Math.round(frame));
}

function motionAt(versionId: string, frame: number | null): string | null {
  if (frame === null) return null;
  return get<{ motion_id: string }>('SELECT motion_id FROM segments WHERE version_id = ? AND start_frame <= ? AND end_frame >= ? ORDER BY start_frame LIMIT 1',
    versionId, frame, frame)?.motion_id ?? null;
}

function alreadyImported(source: SyncSource, externalId: string) {
  return get<{ feedback_id: string | null; text: string | null }>('SELECT feedback_id, text FROM sync_imports WHERE source = ? AND external_id = ?', source, externalId);
}

function remember(source: SyncSource, externalId: string, linkId: string, feedbackId: string | null, text: string | null) {
  run('INSERT OR REPLACE INTO sync_imports (source, external_id, link_id, feedback_id, text, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    source, externalId, linkId, feedbackId, text, now());
}

type NewFeedback = { versionId: string; viewId?: string | null; frame: number | null; parentId: string | null; text: string; strokes: Stroke[]; author: string; source: SyncSource; createdAt: number };

function insertFeedback(input: NewFeedback): string {
  const feedbackId = newId('fb_');
  run(`INSERT INTO feedback (id, version_id, view_id, frame, motion_id, parent_id, text, strokes, author_id, guest_name, source, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?)`,
  feedbackId, input.versionId, input.viewId ?? null, input.parentId ? null : input.frame, input.parentId ? null : motionAt(input.versionId, input.frame), input.parentId,
  input.text.slice(0, 4000), JSON.stringify(input.strokes), input.author.slice(0, 40), input.source, input.createdAt);
  return feedbackId;
}

/** Replies attach to the top-level feedback, like replies written in the app. */
function threadRoot(feedbackId: string | null): string | null {
  if (!feedbackId) return null;
  const row = get<{ id: string; parent_id: string | null }>('SELECT id, parent_id FROM feedback WHERE id = ?', feedbackId);
  return row ? row.parent_id ?? row.id : null;
}

function parseTime(value: string | undefined): number {
  const time = value ? Date.parse(value) : NaN;
  return Number.isFinite(time) ? time : now();
}

export type SyncSketchPayload = {
  reviewId: string | null;
  url: string;
  item: { id: number; name?: string; width?: number; height?: number; frames?: number };
  /** Size of the picture the SyncSketch player drew on; sketch boxes are in these pixels. */
  canvas: { width: number; height: number } | null;
  notes: { id: number; type: string; frame: number | null; text: string | null; created?: string; parentId: number | null; author: string;
    sketch: { url: string; box: { x: number; y: number; width: number; height: number } } | null }[];
};

/** Only download sketch pictures from SyncSketch's own storage. */
function allowedSketchUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && (/(^|\.)amazonaws\.com$/.test(url.hostname) || /(^|\.)syncsketch\.com$/.test(url.hostname));
  } catch { return false; }
}

async function saveSketch(url: string): Promise<string | null> {
  if (!allowedSketchUrl(url)) return null;
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(20_000) });
    if (!response.ok) return null;
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length > 8 * 1024 * 1024 || bytes.subarray(1, 4).toString('latin1') !== 'PNG') return null;
    const file = `${newId('fbimg_')}.png`;
    await writeFile(mediaPath(file), bytes);
    return file;
  } catch { return null; }
}

/**
 * Import the notes of one SyncSketch item (sent by the bookmark button from the user's own
 * logged-in SyncSketch page) into a version. Notes already imported are skipped; edited
 * comment text is updated.
 */
export async function importSyncSketch(linkId: string, versionId: string, payload: SyncSketchPayload,
  camera?: { id: string; offset: number; frameCount: number } | null): Promise<Omit<SyncResult, 'linkId'>> {
  const version = versionsOf(get<{ work_id: string }>('SELECT work_id FROM versions WHERE id = ?', versionId)!.work_id).find((item) => item.id === versionId)!;
  const canvas = payload.canvas && payload.canvas.width > 0 && payload.canvas.height > 0 ? payload.canvas
    : payload.item.width && payload.item.height ? { width: payload.item.width, height: payload.item.height } : null;
  const notes = [...payload.notes].sort((a, b) => parseTime(a.created) - parseTime(b.created));
  const projectId = get<{ project_id: string }>('SELECT project_id FROM sync_links WHERE id = ?', linkId)!.project_id;
  const viewId = camera?.id ?? null;
  const offset = camera?.offset ?? 0;
  const scope = camera ? `${projectId}:${camera.id}` : projectId;
  // Keep legacy note ids on the primary view only. Other cameras have their own drawings and threads.
  const imported = (noteId: number) => alreadyImported('syncsketch', `${scope}:${noteId}`)
    ?? (camera ? undefined : get<{ feedback_id: string | null; text: string | null }>(
      "SELECT i.feedback_id, i.text FROM sync_imports i JOIN sync_links l ON l.id = i.link_id WHERE i.source = 'syncsketch' AND i.external_id = ? AND l.project_id = ?",
      String(noteId), projectId));
  let added = 0;
  let skipped = 0;
  // SyncSketch saves a drawing and the comment written for it as two notes on the same frame; join them back.
  const openSketches: { feedbackId: string; frame: number | null; author: string }[] = [];
  for (const note of notes) {
    // Each project keeps its own copy, so the same notes can also go into another project.
    const externalId = `${scope}:${note.id}`;
    const text = (note.text ?? '').trim();
    const previous = imported(note.id);
    if (previous) {
      if (previous.feedback_id && text && previous.text !== text && note.type !== 'sketch') {
        run('UPDATE feedback SET text = ? WHERE id = ?', text.slice(0, 4000), previous.feedback_id);
        remember('syncsketch', externalId, linkId, previous.feedback_id, text);
      }
      continue;
    }
    const author = note.author?.trim() || '싱크스케치';
    const local = clampFrame(note.frame, camera ?? version);
    const frame = local === null ? null : local + offset;
    const parentId = note.parentId ? threadRoot(imported(note.parentId)?.feedback_id ?? null) : null;

    if (note.type === 'sketch') {
      const box = note.sketch?.box;
      const file = note.sketch && canvas && box ? await saveSketch(note.sketch.url) : null;
      if (!file || !box || !canvas) { remember('syncsketch', externalId, linkId, null, null); skipped++; continue; }
      const image = { file, x: box.x / canvas.width, y: box.y / canvas.height, w: box.width / canvas.width, h: box.height / canvas.height };
      const feedbackId = insertFeedback({ versionId, viewId, frame: frame ?? offset, parentId: null, text: '', strokes: [], author, source: 'syncsketch', createdAt: parseTime(note.created) });
      run('UPDATE feedback SET image = ? WHERE id = ?', JSON.stringify(image), feedbackId);
      openSketches.push({ feedbackId, frame: frame ?? offset, author });
      remember('syncsketch', externalId, linkId, feedbackId, null);
      added++;
      continue;
    }
    if (!text) { remember('syncsketch', externalId, linkId, null, null); skipped++; continue; }
    if (!parentId) {
      // The drawing's author can be "public" when it was made before signing in; then any author on that frame matches.
      const loose = (name: string) => name === author || name === 'public' || name === '싱크스케치';
      const partner = openSketches.find((sketch) => sketch.frame === frame && sketch.author === author)
        ?? openSketches.find((sketch) => sketch.frame === frame && loose(sketch.author))
        ?? (() => {
          // A sketch imported on an earlier click that still has no words.
          const row = get<{ id: string }>(`SELECT f.id FROM feedback f WHERE f.version_id = ? AND f.view_id IS ? AND f.frame IS ?
            AND f.guest_name IN (?, 'public', '싱크스케치') AND f.source = 'syncsketch'
            AND f.image IS NOT NULL AND f.text = '' AND f.parent_id IS NULL
            ORDER BY (f.guest_name = ?) DESC, f.created_at DESC LIMIT 1`, versionId, viewId, frame, author.slice(0, 40), author.slice(0, 40));
          return row ? { feedbackId: row.id, frame, author } : undefined;
        })();
      if (partner) {
        run('UPDATE feedback SET text = ?, guest_name = ?, created_at = MIN(created_at, ?) WHERE id = ?', text.slice(0, 4000), author.slice(0, 40), parseTime(note.created), partner.feedbackId);
        const index = openSketches.indexOf(partner as never);
        if (index >= 0) openSketches.splice(index, 1);
        remember('syncsketch', externalId, linkId, partner.feedbackId, text);
        continue;
      }
    }
    const feedbackId = insertFeedback({ versionId, viewId, frame, parentId, text, strokes: [], author, source: 'syncsketch', createdAt: parseTime(note.created) });
    remember('syncsketch', externalId, linkId, feedbackId, text);
    added++;
  }
  run('UPDATE sync_links SET imported = imported + ?, last_sync_at = ?, last_error = NULL WHERE id = ?', added, now(), linkId);
  return { added, skipped, error: null };
}

async function syncDiscord(link: LinkRow, settings: IntegrationRow | undefined): Promise<Omit<SyncResult, 'linkId'>> {
  const token = settings?.discord_token ?? (() => { throw new discord.DiscordError('디스코드 봇 토큰을 먼저 저장해 주세요.'); })();
  const meta = JSON.parse(link.meta || '{}') as { guildId?: string; history?: number };
  if (!meta.guildId) {
    const channel = await discord.getChannel(token, link.external_id);
    meta.guildId = channel.guild_id;
    run('UPDATE sync_links SET meta = ? WHERE id = ?', JSON.stringify(meta), link.id);
  }
  const works = link.work_id ? [] : all<{ id: string; name: string }>('SELECT id, name FROM works WHERE project_id = ?', link.project_id);
  const messages = await discord.messagesSince(token, link.external_id, link.cursor, meta.history ?? 50);
  let added = 0;
  let skipped = 0;
  let noVersion = 0;
  for (const message of messages) {
    const done = () => run('UPDATE sync_links SET cursor = ? WHERE id = ?', message.id, link.id);
    if (alreadyImported('discord', message.id)) { done(); continue; }
    const text = cleanDiscordText(message);
    const files = (message.attachments ?? []).length;
    if (message.author?.bot || (message.type !== 0 && message.type !== 19) || (!text && files === 0)) {
      remember('discord', message.id, link.id, null, null); skipped++; done(); continue;
    }
    const parentId = threadRoot(message.message_reference?.message_id ? alreadyImported('discord', message.message_reference.message_id)?.feedback_id ?? null : null);
    let versionId: string;
    let frame: number | null = null;
    if (parentId) {
      versionId = get<{ version_id: string }>('SELECT version_id FROM feedback WHERE id = ?', parentId)!.version_id;
    } else {
      const workId = link.work_id ?? matchWorkByName(text, works)?.id ?? null;
      if (!workId) { remember('discord', message.id, link.id, null, null); skipped++; done(); continue; }
      const ref = parseFrameRef(text);
      const version = pickVersion(versionsOf(workId), ref.version);
      if (!version) { remember('discord', message.id, link.id, null, null); skipped++; noVersion++; done(); continue; }
      versionId = version.id;
      frame = clampFrame(ref.frame, version);
    }
    const jump = meta.guildId ? `https://discord.com/channels/${meta.guildId}/${link.external_id}/${message.id}` : '';
    const body = files > 0 ? `${text}${text ? '\n' : ''}📎 첨부 ${files}개${jump ? ` · 디스코드에서 보기: ${jump}` : ''}` : text;
    const author = message.author?.global_name || message.author?.username || '디스코드';
    const feedbackId = insertFeedback({ versionId, frame, parentId, text: body, strokes: [], author, source: 'discord', createdAt: parseTime(message.timestamp) });
    remember('discord', message.id, link.id, feedbackId, text);
    added++;
    done();
  }
  return { added, skipped, error: noVersion ? `영상 버전이 없는 작업의 메시지 ${noVersion}개를 건너뛰었습니다.` : null };
}

const running = new Map<string, Promise<SyncResult>>();

/** Sync one link; concurrent calls for the same link share one run. */
export function syncLink(linkId: string): Promise<SyncResult> {
  const existing = running.get(linkId);
  if (existing) return existing;
  const job = (async (): Promise<SyncResult> => {
    const link = get<LinkRow>('SELECT * FROM sync_links WHERE id = ?', linkId);
    if (!link) return { linkId, added: 0, skipped: 0, error: '연결을 찾을 수 없습니다.' };
    // SyncSketch has no API on non-Enterprise plans; its notes arrive through the bookmark button instead.
    if (link.source !== 'discord') return { linkId, added: 0, skipped: 0, error: null };
    const settings = integration(link.project_id);
    try {
      const result = await syncDiscord(link, settings);
      run('UPDATE sync_links SET imported = imported + ?, last_sync_at = ?, last_error = ? WHERE id = ?', result.added, now(), result.error, linkId);
      return { linkId, ...result };
    } catch (error) {
      const message = error instanceof discord.DiscordError ? error.message : '가져오는 중 오류가 났습니다.';
      if (!(error instanceof discord.DiscordError)) console.error('[sync]', error);
      run('UPDATE sync_links SET last_sync_at = ?, last_error = ? WHERE id = ?', now(), message, linkId);
      return { linkId, added: 0, skipped: 0, error: message };
    }
  })().finally(() => running.delete(linkId));
  running.set(linkId, job);
  return job;
}

export async function syncProject(projectId: string): Promise<SyncResult[]> {
  const links = all<{ id: string }>("SELECT id FROM sync_links WHERE project_id = ? AND source = 'discord' ORDER BY created_at", projectId);
  const results: SyncResult[] = [];
  for (const link of links) results.push(await syncLink(link.id));
  return results;
}

export async function syncEverything() {
  const links = all<{ id: string }>("SELECT id FROM sync_links WHERE source = 'discord' ORDER BY created_at");
  for (const link of links) await syncLink(link.id);
}
