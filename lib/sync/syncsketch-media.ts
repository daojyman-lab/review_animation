/** Download a SyncSketch item's video (and thumbnail) into the media folder. */
import { createWriteStream } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fail } from '../http';
import { mediaPath, probe, removeMedia } from '../media';
import { FPS, MAX_FRAMES } from '../types';

const MAX_VIDEO_BYTES = 4 * 1024 * 1024 * 1024;

/** Only SyncSketch's own storage hosts, never an address taken from elsewhere. */
export function fromSyncSketchStorage(value: string): boolean {
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && /(^|\.)(amazonaws\.com|cloudfront\.net|syncsketch\.com)$/.test(url.hostname)) return true;
    // For local testing only: extra origins (e.g. "http://127.0.0.1:4200") listed by whoever runs the server.
    return (process.env.SYNCSKETCH_TEST_ORIGINS ?? '').split(',').map((item) => item.trim()).filter(Boolean).includes(url.origin);
  } catch { return false; }
}

async function download(url: string, file: string): Promise<boolean> {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(30 * 60_000) });
    if (!response.ok || !response.body) return false;
    const type = response.headers.get('content-type') ?? '';
    if (/text\/html|application\/json/.test(type)) return false;
    if (Number(response.headers.get('content-length') ?? 0) > MAX_VIDEO_BYTES) return false;
    await pipeline(Readable.fromWeb(response.body as never), createWriteStream(file));
    return true;
  } catch {
    await removeMedia(file.split(/[\\/]/).pop()!);
    return false;
  }
}

export type SyncSketchVideo = { urls: string[]; thumb: string | null; frames: number | null; width: number | null; height: number | null };

export async function importSyncSketchVideo(video: SyncSketchVideo, viewId: string) {
  const name = `${viewId}.mp4`;
  let saved = false;
  for (const url of video.urls.filter(fromSyncSketchStorage)) {
    if (await download(url, mediaPath(name))) { saved = true; break; }
  }
  if (!saved) fail(400, '싱크스케치 영상을 내려받지 못했습니다. 싱크스케치 페이지를 새로고침한 뒤 버튼을 다시 눌러 주세요.');
  const measured = await probe(mediaPath(name));
  const frameCount = measured?.frameCount ?? video.frames ?? 0;
  const width = measured?.width || video.width || 1920;
  const height = measured?.height || video.height || 1080;
  if (!Number.isFinite(frameCount) || frameCount < 1 || frameCount > MAX_FRAMES) {
    await removeMedia(name);
    fail(400, `영상 길이를 확인하지 못했거나 ${MAX_FRAMES / FPS}초(${MAX_FRAMES}프레임)를 넘습니다.`);
  }
  let hasThumb = false;
  if (video.thumb && fromSyncSketchStorage(video.thumb)) {
    try {
      const response = await fetch(video.thumb, { signal: AbortSignal.timeout(20_000) });
      const bytes = response.ok ? Buffer.from(await response.arrayBuffer()) : null;
      if (bytes && bytes.length > 0 && bytes.length < 2_000_000) { await writeFile(mediaPath(`${viewId}.jpg`), bytes); hasThumb = true; }
    } catch { /* thumbnail is optional */ }
  }
  return { frameCount, width, height, hasThumb };
}
