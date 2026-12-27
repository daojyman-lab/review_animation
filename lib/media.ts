import { createWriteStream } from 'node:fs';
import { stat, unlink, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';
import { get, MEDIA_DIR } from './db';
import { fail } from './http';
import { fileTag, planRange } from './http-range';
import { FPS, MAX_FRAMES } from './types';

export const mediaPath = (name: string) => path.join(MEDIA_DIR, name);
/** Light playback copy that sits next to an uploaded `${viewId}.mp4`. */
export const reviewName = (viewId: string) => `${viewId}.review.mp4`;

export function validatePoseFrame(frame: number | null, versionId: string | null, motionId: string | null, image: boolean) {
  if (frame === null) return;
  if (!image || !versionId || motionId) fail(400, '포즈 프레임은 한 버전의 이미지에만 지정할 수 있습니다.');
  if (!Number.isSafeInteger(frame) || frame < 0 || !get(
    'SELECT 1 FROM views WHERE version_id = ? AND frame_offset <= ? AND frame_offset + frame_count > ?', versionId, frame, frame
  )) fail(400, '영상 범위 안의 프레임을 지정해 주세요.');
}

export async function saveUpload(file: File, name: string) {
  await pipeline(Readable.fromWeb(file.stream() as never), createWriteStream(mediaPath(name)));
}

export async function saveBlob(file: File, name: string) {
  await writeFile(mediaPath(name), Buffer.from(await file.arrayBuffer()));
}

export async function removeMedia(...names: string[]) {
  const copies = names.filter((name) => name.endsWith('.mp4')).map((name) => reviewName(name.slice(0, -4)));
  await Promise.all([...names, ...copies].map((name) => unlink(mediaPath(name)).catch(() => undefined)));
}

type Probe = { frameCount: number; width: number; height: number };

/** Count frames with ffprobe when it is installed; otherwise trust the browser's measurement. */
export function probe(file: string): Promise<Probe | null> {
  return new Promise((resolve) => {
    const bin = process.env.FFPROBE_PATH ?? 'ffprobe';
    let out = '';
    let child;
    try {
      child = spawn(/*turbopackIgnore: true*/ bin, ['-v', 'error', '-select_streams', 'v:0', '-count_packets', '-show_entries',
        'stream=nb_read_packets,width,height,avg_frame_rate', '-of', 'json', file], { windowsHide: true });
    } catch { resolve(null); return; }
    child.on('error', () => resolve(null));
    child.stdout.on('data', (chunk) => { out += chunk; });
    child.on('close', (code) => {
      if (code !== 0) return resolve(null);
      try {
        const stream = JSON.parse(out).streams?.[0];
        const frameCount = Number(stream?.nb_read_packets);
        if (!stream || !Number.isFinite(frameCount) || frameCount < 1) return resolve(null);
        resolve({ frameCount, width: Number(stream.width), height: Number(stream.height) });
      } catch { resolve(null); }
    });
  });
}

export async function readVideoUpload(form: FormData, viewId: string): Promise<Probe & { hasThumb: boolean }> {
  const file = form.get('file');
  if (!(file instanceof File) || file.size === 0) fail(400, 'MP4 파일을 선택해 주세요.');
  const video = file as File;
  if (!/\.mp4$/i.test(video.name) && video.type !== 'video/mp4') fail(400, 'MP4 파일만 올릴 수 있습니다.');
  const name = `${viewId}.mp4`;
  await saveUpload(video, name);
  const measured = await probe(mediaPath(name));
  const frameCount = measured?.frameCount ?? Math.round(Number(form.get('frameCount')));
  const width = measured?.width ?? Math.round(Number(form.get('width')));
  const height = measured?.height ?? Math.round(Number(form.get('height')));
  if (!Number.isFinite(frameCount) || frameCount < 1 || frameCount > MAX_FRAMES) {
    await removeMedia(name);
    fail(400, `최대 ${MAX_FRAMES / FPS}초(${MAX_FRAMES}프레임) 이하의 30fps MP4를 올려 주세요.`);
  }
  const thumb = form.get('thumb');
  let hasThumb = false;
  if (thumb instanceof File && thumb.size > 0 && thumb.size < 2_000_000) {
    await saveBlob(thumb, `${viewId}.jpg`);
    hasThumb = true;
  }
  return { frameCount, width: width || 1920, height: height || 1080, hasThumb };
}

/** Stream a file with HTTP Range support so browsers can seek precisely. */
export async function serveFile(request: Request, file: string, type: string): Promise<Response> {
  let info;
  try { info = await stat(file); } catch { return new Response('Not found', { status: 404 }); }
  const { size, mtimeMs } = info;
  const { createReadStream } = await import('node:fs');
  // Without a validator, browsers cannot reuse partial video responses and download everything again.
  const tag = fileTag(size, mtimeMs);
  const headers: Record<string, string> = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, max-age=3600', ETag: tag };
  const plan = planRange(request.headers, size, tag);
  if (plan.status === 304) return new Response(null, { status: 304, headers });
  if (plan.status === 416) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
  if (plan.status === 206) {
    const { start, end } = plan;
    const stream = Readable.toWeb(createReadStream(file, { start, end })) as ReadableStream;
    return new Response(stream, { status: 206, headers: { ...headers, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': String(end - start + 1) } });
  }
  return new Response(Readable.toWeb(createReadStream(file)) as ReadableStream, { headers: { ...headers, 'Content-Length': String(size) } });
}
