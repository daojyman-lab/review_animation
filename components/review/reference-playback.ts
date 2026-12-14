import type { FrameRange } from './compare-ranges';

/** Seconds stored with a reference use an exclusive out point. The UI displays both marked frames. */
export function clipFrames(start: number | null, end: number | null, duration: number, fps: number): FrameRange {
  const last = Math.max(0, Math.ceil(duration * fps - 1e-3) - 1);
  const first = Math.min(last, Math.max(0, Math.floor((start ?? 0) * fps + 1e-3)));
  return { start: first, end: end == null ? last : Math.max(first, Math.min(last, Math.ceil(end * fps - 1e-3) - 1)) };
}

export function clipSeconds(range: FrameRange, fps: number) {
  return { start: range.start / fps, end: (range.end + 1) / fps };
}

export function markFrame(range: FrameRange, part: 'start' | 'end', frame: number): FrameRange {
  return part === 'start' ? { start: frame, end: Math.max(frame, range.end) }
    : { start: Math.min(frame, range.start), end: frame };
}

/** Do not interrupt a seek with another small clock correction. Explicit loops and jumps win. */
export function needsResync(target: number, previous: number | null, actual: number, seeking: boolean, sinceSeek: number) {
  const drift = Math.abs(actual - target);
  if (previous === null || target < previous || target - previous > 8) return drift > 0.5;
  return !seeking && drift > 4 && sinceSeek >= 350;
}
