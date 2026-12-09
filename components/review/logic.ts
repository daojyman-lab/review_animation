import type { Feedback, Segment, Version } from '@/lib/types';

export const motionKeys = (segment: Segment) => [segment.motionId, ...segment.mergedFrom];

export function segmentForMotion(version: Version | undefined, motionId: string | null): Segment | undefined {
  if (!version || !motionId) return undefined;
  return version.segments.find((segment) => segment.motionId === motionId) ?? version.segments.find((segment) => segment.mergedFrom.includes(motionId));
}

export function segmentAt(segments: Segment[], frame: number) {
  return segments.find((segment) => frame >= segment.start && frame <= segment.end);
}

export function topLevel(feedback: Feedback[]) {
  return feedback.filter((item) => !item.parentId);
}

export function repliesOf(feedback: Feedback[], id: string) {
  return feedback.filter((item) => item.parentId === id);
}

/** Earlier-version feedback that continues as a to-do on this version's motions. */
export function carriedTodos(feedback: Feedback[], versions: Version[], current: Version) {
  const earlier = new Set(versions.filter((version) => version.number < current.number).map((version) => version.id));
  const keys = new Set(current.segments.flatMap(motionKeys));
  return topLevel(feedback).filter((item) => earlier.has(item.versionId) && item.motionId && keys.has(item.motionId)
    && (!item.done || item.doneVersionId === current.id));
}

/** Unresolved earlier feedback whose motion no longer exists in this version. */
export function orphanTodos(feedback: Feedback[], versions: Version[], current: Version) {
  const earlier = new Set(versions.filter((version) => version.number < current.number).map((version) => version.id));
  const keys = new Set(current.segments.flatMap(motionKeys));
  return topLevel(feedback).filter((item) => earlier.has(item.versionId) && !item.done && item.motionId && !keys.has(item.motionId));
}

export function newMotionId() {
  const bytes = crypto.getRandomValues(new Uint8Array(9));
  return 'm_' + btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function splitSegments(segments: Segment[], frame: number): Segment[] | null {
  const target = segmentAt(segments, frame);
  if (!target || frame <= target.start) return null;
  const used = new Set(segments.map((segment) => segment.color));
  const color = [0, 1, 2, 3, 4, 5, 6, 7].find((value) => !used.has(value)) ?? (target.color + 1) % 8;
  const left = { ...target, end: frame - 1 };
  const right: Segment = { id: `new-${Date.now()}`, motionId: newMotionId(), mergedFrom: [], name: `${target.name} 2`, start: frame, end: target.end, memo: '', color };
  return segments.flatMap((segment) => segment === target ? [left, right] : [segment]);
}

export function mergeWithNext(segments: Segment[], index: number): Segment[] {
  const a = segments[index];
  const b = segments[index + 1];
  if (!a || !b) return segments;
  const merged: Segment = { ...a, end: b.end, mergedFrom: [...new Set([...a.mergedFrom, b.motionId, ...b.mergedFrom])],
    memo: [a.memo, b.memo].filter(Boolean).join('\n') };
  return [...segments.slice(0, index), merged, ...segments.slice(index + 2)];
}

/** Add a segment filling the gap at `frame`, or null when the frame is already covered. */
export function addSegmentAt(segments: Segment[], frame: number, frameCount: number): Segment[] | null {
  if (segmentAt(segments, frame)) return null;
  const before = [...segments].reverse().find((segment) => segment.end < frame);
  const after = segments.find((segment) => segment.start > frame);
  const used = new Set(segments.map((segment) => segment.color));
  const color = [0, 1, 2, 3, 4, 5, 6, 7].find((value) => !used.has(value)) ?? segments.length % 8;
  const segment: Segment = { id: `new-${Date.now()}`, motionId: newMotionId(), mergedFrom: [], name: `동작 ${segments.length + 1}`,
    start: before ? before.end + 1 : 0, end: after ? after.start - 1 : frameCount - 1, memo: '', color };
  return [...segments, segment].sort((x, y) => x.start - y.start);
}

export function rangeLabel(segment: { start: number; end: number }) {
  return `${segment.start}–${segment.end}f`;
}
