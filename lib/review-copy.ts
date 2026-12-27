/**
 * Light copies used for playback. The uploaded original always stays untouched.
 * views.review: 0 = waiting, 1 = ready, -1 = play the original, larger = time a server claimed the job.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { rename, stat, unlink } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DATA_DIR, get, now, run } from './db';
import { mediaPath, reviewName } from './media';
import { copyMode, parsePackets, sameFrames } from './review-copy-plan';
import { FPS } from './types';

const JOB_TIMEOUT = 15 * 60_000;
const RETRY_EVERY = 10 * 60_000;
const store = globalThis as unknown as { __frReviewCopies?: ReturnType<typeof setInterval>; __frReviewBusy?: boolean };

/** FFMPEG_PATH, then a copy the user placed in the data folder, then the installed package, then PATH. */
function ffmpegPath() {
  const exe = process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
  const local = [path.join(DATA_DIR, exe), path.join(/*turbopackIgnore: true*/ process.cwd(), 'node_modules', 'ffmpeg-static', exe)];
  return process.env.FFMPEG_PATH ?? local.find((file) => existsSync(/*turbopackIgnore: true*/ file)) ?? 'ffmpeg';
}

class MissingFfmpeg extends Error {}

/** Run ffmpeg below normal priority and return what it printed. */
function ffmpeg(args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn(/*turbopackIgnore: true*/ ffmpegPath(), ['-hide_banner', '-nostdin', '-v', 'error', ...args], { windowsHide: true });
    const stop = () => { child.kill('SIGKILL'); };
    const timer = setTimeout(stop, JOB_TIMEOUT);
    let out = '';
    let errors = '';
    process.once('exit', stop);
    const finish = () => { clearTimeout(timer); process.removeListener('exit', stop); };
    child.stdout.on('data', (chunk) => { out += chunk; });
    child.stderr.on('data', (chunk) => { errors = (errors + chunk).slice(-1000); });
    child.on('spawn', () => {
      try { os.setPriority(child.pid!, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch { /* best effort */ }
    });
    child.on('error', (error: NodeJS.ErrnoException) => { finish(); reject(error.code === 'ENOENT' ? new MissingFfmpeg() : error); });
    child.on('close', (code) => {
      finish();
      if (code === 0) resolve(out); else reject(new Error(errors.trim() || `ffmpeg ${code}`));
    });
  });
}

const packets = async (file: string) => parsePackets(await ffmpeg(['-i', file, '-map', '0:v:0', '-c', 'copy', '-f', 'framecrc', '-']));

async function makeCopy(viewId: string) {
  const source = mediaPath(`${viewId}.mp4`);
  const target = mediaPath(reviewName(viewId));
  const temporary = `${target}.tmp`;
  try {
    const original = await packets(source);
    const mode = copyMode({ frames: original.times.length, keyframes: original.keyframes, bytes: (await stat(source)).size, fps: FPS });
    const video = mode === 'remux' ? ['-c:v', 'copy'] : [
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '19', '-maxrate', '8M', '-bufsize', '8M', '-pix_fmt', 'yuv420p',
      // Frequent keyframes make stepping back cheap; no B-frames keeps every seek simple.
      '-g', '15', '-bf', '0', '-fps_mode', 'passthrough', '-threads', String(Math.max(1, Math.floor(os.availableParallelism() / 2))),
    ];
    await ffmpeg(['-y', '-i', source, '-map', '0:v:0', '-map', '0:a:0?', ...video, '-c:a', 'copy', '-movflags', '+faststart', '-f', 'mp4', temporary]);
    const copied = await packets(temporary);
    if (!sameFrames(original.times, copied.times)) throw new Error(`frames differ: ${original.times.length} -> ${copied.times.length}`);
    await rename(temporary, target);
  } finally {
    await unlink(temporary).catch(() => undefined);
  }
}

async function work() {
  if (store.__frReviewBusy) return;
  store.__frReviewBusy = true;
  try {
    for (;;) {
      const stale = now() - 2 * JOB_TIMEOUT;
      const view = get<{ id: string; review: number }>(
        'SELECT id, review FROM views WHERE review = 0 OR (review > 1 AND review < ?) ORDER BY created_at DESC LIMIT 1', stale);
      if (!view) return;
      // The desktop app and the sharing server can use the same database. Only one takes each video.
      const claim = now();
      if (!run('UPDATE views SET review = ? WHERE id = ? AND review = ?', claim, view.id, view.review).changes) continue;
      let result = 1;
      try { await makeCopy(view.id); } catch (error) {
        if (error instanceof MissingFfmpeg) {
          run('UPDATE views SET review = 0 WHERE id = ? AND review = ?', view.id, claim);
          console.warn('[review-copy] ffmpeg가 없어 원본 영상으로 재생합니다.');
          return;
        }
        result = -1;
        console.error('[review-copy]', view.id, (error as Error).message);
      }
      // The camera may have been deleted while its copy was being made.
      if (!run('UPDATE views SET review = ? WHERE id = ? AND review = ?', result, view.id, claim).changes && !get('SELECT 1 FROM views WHERE id = ?', view.id)) {
        await unlink(mediaPath(reviewName(view.id))).catch(() => undefined);
      }
    }
  } catch (error) { console.error('[review-copy]', error); } finally { store.__frReviewBusy = false; }
}

/** Start on a new upload without delaying its response. */
export function queueReviewCopies() { setTimeout(() => void work(), 0); }

/** Cover existing videos and anything left from an earlier run. */
export function startReviewCopies() {
  if (store.__frReviewCopies) return;
  store.__frReviewCopies = setInterval(() => void work(), RETRY_EVERY);
  store.__frReviewCopies.unref?.();
  setTimeout(() => void work(), 3000).unref?.();
}
