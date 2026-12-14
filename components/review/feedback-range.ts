import type { FrameRange } from './compare-ranges';

export function feedbackRange(text: string | null, bounds: FrameRange): FrameRange | null {
  const match = text?.match(/^\s*(\d+)\s*f?\s*[~～–-]\s*(\d+)\s*f?\s*$/i);
  if (!match) return null;
  const start = Number(match[1]), end = Number(match[2]);
  return start >= bounds.start && end >= start && end <= bounds.end ? { start, end } : null;
}

export function feedbackAt(item: { frame: number | null; endFrame?: number | null }, frame: number) {
  return item.frame !== null && item.frame <= frame && frame <= (item.endFrame ?? item.frame);
}

export function frameLabel(item: { frame: number | null; endFrame?: number | null }) {
  if (item.frame === null) return '';
  return item.endFrame == null ? item.frame + 'f' : item.frame + '~' + item.endFrame + 'f';
}
