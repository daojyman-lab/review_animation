/** Inclusive, zero-based frames on the source's timeline (including the camera offset). */
export type FrameRange = { start: number; end: number };
export type CompareCuts = Record<string, FrameRange>;
export type RangePart = 'start' | 'end' | 'move' | 'draw';
export type CompareTrack = {
  key: string;
  slot: string;
  name: string;
  bounds: FrameRange;
  range: FrameRange;
};

export function limitFrame(frame: number, bounds: FrameRange) {
  return Math.min(bounds.end, Math.max(bounds.start, Math.round(frame)));
}

export function fitRange(bounds: FrameRange, range?: FrameRange | null): FrameRange {
  if (!range || !Number.isFinite(range.start) || !Number.isFinite(range.end)) return bounds;
  const start = Math.max(bounds.start, Math.round(range.start));
  const end = Math.min(bounds.end, Math.round(range.end));
  return start <= end ? { start, end } : bounds;
}

export function referenceBounds(seconds: number, fps: number) {
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  return { start: 0, end: Math.max(0, Math.ceil(seconds * fps - 1e-3) - 1) };
}

/** A shorter clip holds its last frame until A loops. */
export function alignedFrame(frame: number, base: number, range: FrameRange) {
  return limitFrame(range.start + frame - base, range);
}

export function dragRange(bounds: FrameRange, initial: FrameRange, part: RangePart, anchor: number, frame: number): FrameRange {
  const point = limitFrame(frame, bounds);
  switch (part) {
    case 'start': return { start: Math.min(point, initial.end), end: initial.end };
    case 'end': return { start: initial.start, end: Math.max(point, initial.start) };
    case 'move': {
      const delta = Math.max(bounds.start - initial.start, Math.min(bounds.end - initial.end, point - anchor));
      return { start: initial.start + delta, end: initial.end + delta };
    }
    case 'draw': return { start: Math.min(anchor, point), end: Math.max(anchor, point) };
  }
}
