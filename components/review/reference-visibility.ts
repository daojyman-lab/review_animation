import type { Reference, Segment, Version } from '@/lib/types';

export type Visibility = Record<string, boolean>;

function flags(value: unknown): Visibility | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return Object.fromEntries(Object.entries(value).filter((pair): pair is [string, boolean] => typeof pair[1] === 'boolean'));
}

export const visibilityKey = (workKey: string) => `${workKey}:visibility`;

export function readVisibility(key: string, versions: Version[], readJSON: (key: string) => unknown): Visibility {
  const saved = flags(readJSON(visibilityKey(key)));
  if (saved) return saved;

  // Older clients stored even common references per version, without timestamps.
  // Keep explicit hides on conflict so navigating cannot bring a closed card back.
  const result: Visibility = {};
  for (const version of versions) {
    const dock = readJSON(`${key}:dock:${version.id}`) as { overrides?: unknown } | null;
    for (const [id, show] of Object.entries(flags(dock?.overrides) ?? {})) {
      if (result[id] !== false) result[id] = show;
    }
  }
  return result;
}

export function updateVisibility(items: Reference[], overrides: Visibility, id: string, show: boolean): Visibility {
  // Prune deleted cards only. A card outside the current version still has a preference.
  const ids = new Set(items.map((item) => item.id));
  const next = Object.fromEntries(Object.entries(overrides).filter(([refId]) => ids.has(refId)));
  next[id] = show;
  return next;
}

export function visibleReferences(items: Reference[], versionId: string | null, selected: Segment | null, overrides: Visibility, frame?: number) {
  return items.filter((item) => {
    if (item.versionId && item.versionId !== versionId) return false;
    if (item.frame != null && item.frame !== frame) return false;
    return overrides[item.id] ?? (!item.motionId || item.motionId === selected?.motionId || selected?.mergedFrom.includes(item.motionId));
  });
}
