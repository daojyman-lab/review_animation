'use client';

import { useMemo, useState } from 'react';
import type { Segment, WorkPayload } from '@/lib/types';
import { layoutOf, type LayoutId } from './draw-toolbar';
import type { LivePane } from './live';
import { cleanRefsView, clipView, type RefsView } from './reference-compare';
import { hasPreview, readVisibility, updateVisibility, visibilityKey, visibleReferences, type Visibility } from './reference-visibility';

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

export function useReferenceDock(data: WorkPayload | null, versionId: string | null, selected: Segment | null, frame: number) {
  // Folding belongs to a version. A manual show/hide choice belongs to the reference itself.
  const key = data ? workKey(data) : '';
  const dockKey = key && versionId ? `${key}:dock:${versionId}` : '';
  const storedOpen = useMemo(() => {
    const open = dockKey && readJSON(dockKey)?.open;
    return typeof open === 'boolean' ? open : dockKey && readLocal('fr_ref_dock') === '0' ? false : null;
  }, [dockKey]);
  const [openByDock, setOpenByDock] = useState<Record<string, boolean>>({});

  const stored = useMemo(() => data?.references.length ? readVisibility(key, data.versions, readJSON) : {}, [key, data]);
  const [choices, setChoices] = useState<Record<string, Visibility>>({});
  const overrides = choices[key] ?? stored;
  const visibleRefs = visibleReferences(data?.references ?? [], versionId, selected, overrides, frame);
  // Until the user folds or opens the panel, it opens only when it has something to show.
  const dockOpen = openByDock[dockKey] ?? storedOpen ?? hasPreview(data?.references ?? [], versionId, selected, overrides);

  function setDockOpen(open: boolean) {
    if (!dockKey) return;
    setOpenByDock((prev) => ({ ...prev, [dockKey]: open }));
    // Keep legacy overrides until the first visibility change saves them under the work.
    writeLocal(dockKey, JSON.stringify({ ...readJSON(dockKey), open }));
  }

  function toggleRef(id: string) {
    if (!key || !data || !versionId) return;
    const show = !visibleRefs.some((item) => item.id === id);
    const next = updateVisibility(data.references, overrides, id, show);
    setChoices((prev) => ({ ...prev, [key]: next }));
    writeLocal(visibilityKey(key), JSON.stringify(next));
    if (show && !dockOpen) setDockOpen(true);
  }

  return { visibleRefs, dockOpen, setDockOpen, toggleRef };
}

type ReferenceScreen = {
  versionId: string;
  viewId: string;
  motion: string | null;
  frame: number;
  refsTab: boolean;
  layout: LayoutId;
  panes: LivePane[];
  refsView?: RefsView | null;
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
  const refsLayout = layoutOf(saved.refsView?.layout ?? '1');
  const refs = cleanRefsView(saved.refsView, refsLayout.panes, (id) => data.references.some((item) => item.id === id)
    || data.versions.some((item) => item.views.some((view) => view.id === clipView(id))));
  return {
    version,
    viewId: version.views.find((view) => view.id === saved.viewId)?.id ?? null,
    motion: typeof saved.motion === 'string' ? saved.motion : null,
    frame: Number.isInteger(saved.frame) ? Math.max(0, Math.min(version.frameCount - 1, saved.frame)) : 0,
    refsTab: saved.refsTab === true,
    layout: layout.id,
    panes,
    refsView: refs && { layout: refsLayout.id, ...refs },
  };
}
