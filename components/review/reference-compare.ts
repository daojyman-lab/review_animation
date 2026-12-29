import { fitRange, referenceBounds, type CompareTrack, type FrameRange } from './compare-ranges.ts';
import type { LayoutId } from './draw-toolbar';
import type { Reference, Segment, Version } from '../../lib/types';

/** A split screen whose main pane shows a reference. The other panes hold references or work clips. */
export type RefsView = {
  layout: LayoutId;
  /** A reference or work clip per pane, A first. Null is a pane still waiting for a choice. */
  ids: (string | null)[];
  /** Playback range picked for each pane; null uses the range saved with the reference. */
  cuts: (FrameRange | null)[];
};

/** The shared clock of that screen. Frame 0 is the first frame of every pane's range. */
export type RefsPlayback = { frame: number; playing: boolean; rate: number; loop: boolean };

export const REF_SLOTS = ['A', 'B', 'C', 'D'];

/** Work clips share the panes with references. Their ids carry a prefix so the two never mix. */
const CLIP = 'view:';
export const clipId = (viewId: string) => CLIP + viewId;
export const clipView = (id: string) => id.startsWith(CLIP) ? id.slice(CLIP.length) : null;

/** Change the number of panes, keeping what is shown. New panes start empty. */
export function resizePanes(view: RefsView, layout: LayoutId, panes: number): RefsView {
  const fit = <T,>(list: (T | null)[]) => Array.from({ length: panes }, (_, i) => list[i] ?? null);
  return { layout, ids: fit(view.ids), cuts: fit(view.cuts) };
}

export function setPane(view: RefsView, index: number, id: string | null): RefsView {
  return { ...view, ids: view.ids.map((item, i) => i === index ? id : item), cuts: view.ids.map((_, i) => i === index ? null : view.cuts[i] ?? null) };
}

/** Playable panes with their frame ranges. Pictures, pages and clips of unknown length have no track. */
export function refTracks(view: RefsView, references: Pick<Reference, 'id' | 'kind' | 'title' | 'start' | 'end'>[],
  durations: Record<string, number>, fps: number): CompareTrack[] {
  return view.ids.flatMap((id, index) => {
    const item = references.find((ref) => ref.id === id);
    if (!item || (item.kind !== 'video' && item.kind !== 'youtube')) return [];
    const bounds = referenceBounds(durations[item.id], fps);
    if (!bounds) return [];
    const saved = { start: Math.floor((item.start ?? 0) * fps + 1e-3), end: referenceBounds(item.end ?? 0, fps)?.end ?? bounds.end };
    const slot = REF_SLOTS[index];
    return [{ slot, key: slot + ':' + item.id, name: item.title, bounds, range: fitRange(bounds, view.cuts[index] ?? saved) }];
  });
}

/** The longest range sets the length. Shorter clips wait on their last frame, then all restart together. */
export function clockLength(tracks: Pick<CompareTrack, 'range'>[]) {
  return Math.max(0, ...tracks.map(({ range }) => range.end - range.start + 1));
}

/** Motions of the first work clip on screen, moved onto the shared clock. */
export function clipSegments(tracks: CompareTrack[], ids: (string | null)[], versions: Pick<Version, 'segments' | 'views'>[]): Segment[] {
  for (const track of tracks) {
    const viewId = clipView(ids[REF_SLOTS.indexOf(track.slot)] ?? '');
    const version = viewId ? versions.find((item) => item.views.some((view) => view.id === viewId)) : null;
    if (!version) continue;
    const origin = version.views.find((view) => view.id === viewId)!.offset + track.range.start;
    const last = track.range.end - track.range.start;
    return version.segments.flatMap((segment) => {
      const start = Math.max(0, segment.start - origin), end = Math.min(last, segment.end - origin);
      return start <= end ? [{ ...segment, start, end }] : [];
    });
  }
  return [];
}

/** Validate a stored or received screen. A deleted reference leaves its pane empty. */
export function cleanRefsView(value: unknown, panes: number, known: (id: string) => boolean): Pick<RefsView, 'ids' | 'cuts'> | null {
  const view = value as Partial<RefsView> | null;
  if (panes < 2 || !Array.isArray(view?.ids) || view.ids.length !== panes) return null;
  const ids = view.ids.map((id) => typeof id === 'string' && known(id) ? id : null);
  if (!ids.some(Boolean)) return null;
  const cuts = Array.isArray(view.cuts) ? view.cuts : [];
  return { ids, cuts: ids.map((id, i) => id && Number.isFinite(cuts[i]?.start) && Number.isFinite(cuts[i]?.end) ? { start: cuts[i]!.start, end: cuts[i]!.end } : null) };
}
