'use client';

import { useMemo, useState } from 'react';
import type { Reference, Segment, WorkPayload } from '@/lib/types';
import { layoutOf, type LayoutId } from './draw-toolbar';
import type { LivePane } from './live';

// Storage may be blocked or full. Keep the controls usable in memory in either case.
export function readLocal(key: string) {
  try { return localStorage.getItem(key); } catch { return null; }
}

export function writeLocal(key: string, value: string) {
  try { localStorage.setItem(key, value); } catch { /* Browser storage unavailable. */ }
}

function readJSON(key: string) {
  try { return JSON.parse(readLocal(key) ?? 'null'); } catch { return null; }
}

function workKey(data: WorkPayload) {
  return `fr_refs_v1:${data.preferenceScope}:${data.work.id}`;
}

type Dock = { open: boolean; overrides: Record<string, boolean> };

function readDock(key: string): Dock {
  const saved = key ? readJSON(key) : null;
  const open = typeof saved?.open === 'boolean' ? saved.open : !key || readLocal('fr_ref_dock') !== '0';
  const overrides = Object.fromEntries(Object.entries(saved?.overrides ?? {}).filter((pair): pair is [string, boolean] => typeof pair[1] === 'boolean'));
  return { open, overrides };
}

export function useReferenceDock(data: WorkPayload | null, versionId: string | null, selected: Segment | null) {
  const key = data && versionId ? `${workKey(data)}:dock:${versionId}` : '';
  const stored = useMemo(() => readDock(key), [key]);
  const [changes, setChanges] = useState<Record<string, Dock>>({});
  const dock = changes[key] ?? stored;
  const eligible = (item: Reference) => !item.versionId || item.versionId === versionId;
  // Only explicit choices override automatic visibility for the current motion.
  const visibleRefs = (data?.references ?? []).filter((item) => eligible(item) && (dock.overrides[item.id] ??
    (!item.motionId || item.motionId === selected?.motionId || selected?.mergedFrom.includes(item.motionId))));

  function save(open: boolean, overrides = dock.overrides) {
    if (!key || !data) return;
    const ids = new Set(data.references.filter(eligible).map((item) => item.id));
    const next = { open, overrides: Object.fromEntries(Object.entries(overrides).filter(([id]) => ids.has(id))) };
    setChanges((prev) => ({ ...prev, [key]: next }));
    writeLocal(key, JSON.stringify(next));
  }

  function toggleRef(id: string) {
    const show = !visibleRefs.some((item) => item.id === id);
    save(show || dock.open, { ...dock.overrides, [id]: show });
  }

  return { visibleRefs, dockOpen: dock.open, setDockOpen: (open: boolean) => save(open), toggleRef };
}

type ReferenceScreen = {
  versionId: string;
  viewId: string;
  motion: string | null;
  frame: number;
  refsTab: boolean;
  layout: LayoutId;
  panes: LivePane[];
};

export function rememberReferenceScreen(data: WorkPayload, screen: ReferenceScreen) {
  if (!data.references.length) return;
  const panes = screen.panes.some((pane) => pane.refId) ? screen.panes : [];
  writeLocal(workKey(data), JSON.stringify({ ...screen, panes, latest: data.versions.at(-1)?.id }));
}

export function readReferenceScreen(data: WorkPayload) {
  if (!data.references.length) return null;
  const saved = readJSON(workKey(data)) as (ReferenceScreen & { latest: string }) | null;
  if (!saved || saved.latest !== data.versions.at(-1)?.id) return null;
  const version = data.versions.find((item) => item.id === saved.versionId);
  if (!version) return null;
  const layout = layoutOf(saved.layout);
  const validPane = (pane: LivePane) => pane?.refId
    ? data.references.some((item) => item.id === pane.refId)
    : data.versions.some((item) => item.id === pane?.versionId && item.views.length &&
      (pane.viewId === null || item.views.some((view) => view.id === pane.viewId)));
  const panes = Array.isArray(saved.panes) && saved.panes.length === layout.panes - 1 && saved.panes.every(validPane)
    ? saved.panes : [];
  return {
    version,
    viewId: version.views.find((view) => view.id === saved.viewId)?.id ?? null,
    motion: typeof saved.motion === 'string' ? saved.motion : null,
    frame: Number.isInteger(saved.frame) ? Math.max(0, Math.min(version.frameCount - 1, saved.frame)) : 0,
    refsTab: saved.refsTab === true,
    layout: layout.id,
    panes,
  };
}
