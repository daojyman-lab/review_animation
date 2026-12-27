export type Packets = { times: number[]; keyframes: number };

/** Read ffmpeg's framecrc listing: "stream, dts, pts, duration, size, crc[, F=flags]" with flags printed for non-keyframes. */
export function parsePackets(text: string): Packets {
  const base = /^#tb 0: (\d+)\/(\d+)/m.exec(text);
  const unit = base ? Number(base[1]) / Number(base[2]) : 0;
  const times: number[] = [];
  let keyframes = 0;
  for (const line of text.split('\n')) {
    if (!/^0,/.test(line)) continue;
    times.push(Number(line.split(',')[2]) * unit);
    const flags = /F=0x([0-9A-F]+)/i.exec(line);
    if (!flags || parseInt(flags[1], 16) & 1) keyframes++;
  }
  return { times: times.sort((a, b) => a - b), keyframes };
}

/** Feedback is pinned to frame numbers, so every frame must exist and appear at the same moment. */
export function sameFrames(a: number[], b: number[]) {
  return a.length > 0 && a.length === b.length && a.every((time, index) => Math.abs(time - b[index]) < 0.004);
}

/** Files that already seek and stream well keep their exact picture; only the container is reordered. */
export function copyMode({ frames, keyframes, bytes, fps }: { frames: number; keyframes: number; bytes: number; fps: number }): 'remux' | 'encode' {
  const light = bytes * 8 * fps / Math.max(1, frames) <= 10_000_000;
  return light && frames / Math.max(1, keyframes) <= 20 ? 'remux' : 'encode';
}
