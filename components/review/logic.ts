import type { Feedback, Reference, Segment, Version } from '@/lib/types';

export const motionKeys = (segment: Segment) => [segment.motionId, ...segment.mergedFrom];

export function segmentForMotion(version: Version | undefined, motionId: string | null): Segment | undefined {
  if (!version || !motionId) return undefined;
  return version.segments.find((segment) => segment.motionId === motionId) ?? version.segments.find((segment) => segment.mergedFrom.includes(motionId));
}

export function segmentAt(segments: Segment[], frame: number) {
  return segments.find((segment) => frame >= segment.start && frame <= segment.end);
}

export type FeedbackFilters = { versionId: string; motionId: string; status: 'all' | 'open' | 'done' };
export const defaultFeedbackFilters: FeedbackFilters = { versionId: '', motionId: '', status: 'all' };

export function feedbackInSegment(item: Feedback, segment: Segment) {
  // A frame may have moved to another segment after an edit. Ranges include both ends.
  return item.frame !== null
    ? item.frame <= segment.end && (item.endFrame ?? item.frame) >= segment.start
    : !!item.motionId && (item.motionId === segment.motionId || segment.mergedFrom.includes(item.motionId));
}

function motionOptions(scope: Version[]) {
  const motions = new Map<string, { segment: Segment; number: number; shared: boolean }>();
  for (const version of scope) {
    for (const segment of version.segments) {
      const prev = motions.get(segment.motionId);
      if (prev) prev.shared = true;
      else motions.set(segment.motionId, { segment, number: version.number, shared: false });
    }
  }
  return motions;
}

export type ReferenceFilters = { versionId: string; motionId: string };
export const defaultReferenceFilters: ReferenceFilters = { versionId: '', motionId: '' };

/** The default follows the player and includes common references. Explicit versions are exact. */
export function referenceScope(versions: Version[], currentId: string | null, requested: ReferenceFilters) {
  const newestFirst = [...versions].sort((a, b) => b.number - a.number);
  const byId = new Map(versions.map(v => [v.id, v]));
  const versionId = byId.has(requested.versionId) || ['all', 'common'].includes(requested.versionId) ? requested.versionId : '';
  const source = byId.get(versionId || currentId || '');
  const scope = source ? [source] : newestFirst;
  const motions = motionOptions(scope);
  const motionId = motions.has(requested.motionId) || ['general', 'poses', 'unassigned'].includes(requested.motionId) ? requested.motionId : '';
  return { filters: { versionId, motionId }, motions: [...motions.values()], versions: newestFirst, source, scope, byId };
}

export function filterReferences(versions: Version[], references: Reference[], currentId: string | null, requested: ReferenceFilters) {
  const { filters, motions, versions: newestFirst, source, scope, byId } = referenceScope(versions, currentId, requested);
  const { versionId, motionId } = filters;
  const segmentOf = (item: Reference) => {
    const version = item.versionId ? byId.get(item.versionId) : source;
    if (item.frame != null) return version && segmentAt(version.segments, item.frame);
    if (version) return segmentForMotion(version, item.motionId);
    for (const candidate of scope) {
      const match = segmentForMotion(candidate, item.motionId);
      if (match) return match;
    }
  };
  const items = references.filter(item => {
    if (item.versionId && !byId.has(item.versionId)) return false;
    if (!versionId && item.versionId && item.versionId !== currentId) return false;
    if (versionId === 'common' && item.versionId) return false;
    if (versionId && source && item.versionId !== versionId) return false;
    if (!motionId) return true;
    const general = item.frame == null && !item.motionId;
    if (motionId === 'general') return general;
    if (motionId === 'poses') return item.frame != null;
    if (motionId === 'unassigned') return !general && !segmentOf(item);
    if (item.motionId === motionId) return true;
    const segment = segmentOf(item);
    return !!segment && (segment.motionId === motionId || segment.mergedFrom.includes(motionId));
  });
  return { filters, items, motions, versions: newestFirst, source, segmentOf };
}

/** Filter root threads only. A motion can span versions with different frame boundaries. */
export function filterFeedback(versions: Version[], feedback: Feedback[], requested: FeedbackFilters) {
  const newestFirst = [...versions].sort((a, b) => b.number - a.number);
  const chosen = versions.find(v => v.id === requested.versionId);
  const scope = chosen ? [chosen] : newestFirst;
  const motions = motionOptions(scope);
  const motionId = motions.has(requested.motionId) || ['general', 'unassigned'].includes(requested.motionId) ? requested.motionId : '';
  const filters = { ...requested, versionId: chosen?.id ?? '', motionId };
  const replies = new Map<string, Feedback[]>();
  const byVersion = new Map(scope.map(v => [v.id, [] as Feedback[]]));
  for (const item of feedback) {
    if (item.parentId) {
      const thread = replies.get(item.parentId) ?? [];
      thread.push(item);
      replies.set(item.parentId, thread);
    } else byVersion.get(item.versionId)?.push(item);
  }

  let openCount = 0;
  const groups = scope.map(version => {
    const selected = segmentForMotion(version, motionId);
    const anchor = (item: Feedback) => item.frame ?? segmentForMotion(version, item.motionId)?.start ?? -1;
    const items = byVersion.get(version.id)!.filter(item => {
      const general = item.frame === null && !item.motionId;
      if (motionId === 'general') return general;
      if (motionId === 'unassigned') return !general && !version.segments.some(s => feedbackInSegment(item, s));
      if (!motionId) return true;
      return selected ? feedbackInSegment(item, selected) : item.motionId === motionId;
    });
    openCount += items.filter(item => !item.done).length;
    const visible = items.filter(item => filters.status === 'all' || item.done === (filters.status === 'done'));
    visible.sort((a, b) => anchor(a) - anchor(b) || a.createdAt - b.createdAt);
    return { version, items: visible };
  }).filter(group => group.items.length);
  return { filters, versions: newestFirst, motions: [...motions.values()], replies, groups, openCount };
}

export function newMotionId() {
  const bytes = crypto.getRandomValues(new Uint8Array(9));
  return 'm_' + btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Quick names animators commonly give to motion segments, grouped for the picker. */
export const SEGMENT_NAME_PRESETS: { group: string; names: string[] }[] = [
  { group: '기본 동작', names: ['준비', '예비동작', '액션', '접촉', '임팩트', '팔로스루', '오버슈트', '세틀', '홀드'] },
  { group: '걷기 · 달리기', names: ['접지 (Contact)', '다운 (Down)', '패싱 (Passing)', '업 (Up)', '도약', '체공', '착지'] },
  { group: '연기', names: ['시선', '반응', '대사', '턴', '정지'] },
];

const DEFAULT_BASE = '동작';

/** Strip trailing " 2", " 3 4"… so repeated splits don't pile up numbers. */
export function baseSegmentName(name: string) {
  const base = name.replace(/(\s+\d+)+\s*$/, '').trim();
  return !base || base === '전체 동작' ? DEFAULT_BASE : base;
}

/** `${base} N` with the smallest N (from `from`) not already used by another segment. */
export function uniqueSegmentName(segments: Segment[], base: string, from = 2, ignore?: Segment) {
  const taken = new Set(segments.filter((segment) => segment !== ignore).map((segment) => segment.name.trim()));
  if (from <= 1 && !taken.has(base)) return base;
  let n = Math.max(from, 2);
  while (taken.has(`${base} ${n}`)) n += 1;
  return `${base} ${n}`;
}

export function splitSegments(segments: Segment[], frame: number): Segment[] | null {
  const target = segmentAt(segments, frame);
  if (!target || frame <= target.start) return null;
  const used = new Set(segments.map((segment) => segment.color));
  const color = [0, 1, 2, 3, 4, 5, 6, 7].find((value) => !used.has(value)) ?? (target.color + 1) % 8;
  const base = baseSegmentName(target.name);
  // The single default "전체 동작" becomes "동작 1" once it is split, so the pieces read 동작 1, 동작 2, …
  const leftName = target.name.trim() === '전체 동작' ? uniqueSegmentName(segments, base, 1, target).replace(/^동작$/, '동작 1') : target.name;
  const left = { ...target, end: frame - 1, name: leftName };
  const others = segments.filter((segment) => segment !== target).concat(left);
  const right: Segment = { id: `new-${Date.now()}`, motionId: newMotionId(), mergedFrom: [], name: uniqueSegmentName(others, base), start: frame, end: target.end, memo: '', color };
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
  const segment: Segment = { id: `new-${Date.now()}`, motionId: newMotionId(), mergedFrom: [], name: uniqueSegmentName(segments, DEFAULT_BASE, segments.length + 1),
    start: before ? before.end + 1 : 0, end: after ? after.start - 1 : frameCount - 1, memo: '', color };
  return [...segments, segment].sort((x, y) => x.start - y.start);
}

/** Drag from the original bounds. Contiguous segments share their boundary and keep at least one frame. */
export function dragSegment(segments: Segment[], index: number, part: 'start' | 'end' | 'move', delta: number, frameCount: number): Segment[] {
  const seg = segments[index];
  const prev = segments[index - 1];
  const next = segments[index + 1];
  const joinedLeft = prev && prev.end + 1 === seg.start;
  const joinedRight = next && seg.end + 1 === next.start;
  const min = !prev ? 0 : joinedLeft ? prev.start + 1 : prev.end + 1;
  const max = !next ? frameCount - 1 : joinedRight ? next.end - 1 : next.start - 1;
  const lower = part === 'end' ? seg.start - seg.end : min - seg.start;
  const upper = part === 'start' ? seg.end - seg.start : max - seg.end;
  const shift = Math.max(lower, Math.min(upper, delta));
  if (!shift) return segments;
  const start = part === 'end' ? seg.start : seg.start + shift;
  const end = part === 'start' ? seg.end : seg.end + shift;
  const result = segments.slice();
  result[index] = { ...seg, start, end };
  if (joinedLeft && start !== seg.start) result[index - 1] = { ...prev, end: start - 1 };
  if (joinedRight && end !== seg.end) result[index + 1] = { ...next, start: end + 1 };
  return result;
}

export function rangeLabel(segment: { start: number; end: number }) {
  return `${segment.start}–${segment.end}f`;
}

export type CopyMode = 'replace' | 'merge';

/**
 * Bring another version's segments into this one, keeping each motion's id so feedback,
 * references and comparisons line up across versions. Ranges are clipped to this version's length
 * and version-specific memos are left out.
 * - replace: the source segments become this version's segments.
 * - merge: current segments stay; source motions not already here fill the free frames they cover.
 */
export function copySegments(current: Segment[], source: Segment[], mode: CopyMode, frameCount: number): Segment[] {
  const last = frameCount - 1;
  const clip = (segment: Segment): Segment | null => segment.start > last ? null
    : { ...segment, id: `copy-${segment.motionId}`, mergedFrom: [...segment.mergedFrom], end: Math.min(segment.end, last), memo: '' };
  const copied = [...source].sort((a, b) => a.start - b.start).map(clip).filter((segment): segment is Segment => !!segment);
  if (mode === 'replace') return copied;
  const known = new Set(current.flatMap(motionKeys));
  const result = [...current];
  for (const segment of copied) {
    if (motionKeys(segment).some((key) => known.has(key))) continue;
    // Take the longest run of frames inside the source range that no segment covers yet.
    let best: { start: number; end: number } | null = null;
    let runStart = -1;
    for (let f = segment.start; f <= segment.end + 1; f++) {
      const free = f <= segment.end && !segmentAt(result, f);
      if (free && runStart < 0) runStart = f;
      if (!free && runStart >= 0) {
        if (!best || f - 1 - runStart > best.end - best.start) best = { start: runStart, end: f - 1 };
        runStart = -1;
      }
    }
    if (!best) continue;
    result.push({ ...segment, ...best });
    for (const key of motionKeys(segment)) known.add(key);
  }
  return result.sort((a, b) => a.start - b.start);
}
