import { fitRange, referenceBounds, type CompareTrack, type FrameRange } from './compare-ranges.ts';
import type { LayoutId } from './draw-toolbar';
import type { Reference } from '../../lib/types';

/** A split screen where every pane shows a reference. The work video is not part of it. */
export type RefsView = {
  layout: LayoutId;
  /** One reference per pane, A first. Null is a pane still waiting for a choice. */
  ids: (string | null)[];
  /** Playback range picked for each pane; null uses the range saved with the reference. */
  cuts: (FrameRange | null)[];
};

/** The shared clock of that screen. Frame 0 is the first frame of every pane's range. */
export type RefsPlayback = { frame: number; playing: boolean; rate: number; loop: boolean };

export const REF_SLOTS = ['A', 'B', 'C', 'D'];

/** Keep the current choices and fill the remaining panes with references that are not shown yet. */
export function fillPanes(current: (string | null)[], candidates: string[], panes: number): (string | null)[] {
  const ids = current.slice(0, panes);
  const unused = [...new Set(candidates)].filter((id) => !ids.includes(id));
  while (ids.length < panes) ids.push(null);
  return ids.map((id) => id ?? unused.shift() ?? null);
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

/** Validate a stored or received screen. A deleted reference leaves its pane empty. */
export function cleanRefsView(value: unknown, panes: number, known: (id: string) => boolean): Pick<RefsView, 'ids' | 'cuts'> | null {
  const view = value as Partial<RefsView> | null;
  if (panes < 2 || !Array.isArray(view?.ids) || view.ids.length !== panes) return null;
  const ids = view.ids.map((id) => typeof id === 'string' && known(id) ? id : null);
  if (!ids.some(Boolean)) return null;
  const cuts = Array.isArray(view.cuts) ? view.cuts : [];
  return { ids, cuts: ids.map((id, i) => id && Number.isFinite(cuts[i]?.start) && Number.isFinite(cuts[i]?.end) ? { start: cuts[i]!.start, end: cuts[i]!.end } : null) };
}
