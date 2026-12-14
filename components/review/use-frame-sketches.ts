'use client';

import { useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import type { FrameSketch, Stroke, WorkPayload } from '@/lib/types';
import { api, withShare } from '../api';

type Change = { versionId: string; viewId: string; frame: number; add?: FrameSketch; remove?: string[] };

function apply(sketches: FrameSketch[], change: Change) {
  if (change.add) return sketches.some((s) => s.id === change.add!.id) ? sketches : [...sketches, change.add];
  const ids = new Set(change.remove);
  return sketches.filter((s) => !ids.has(s.id));
}

function strokeId() {
  return 'sk_' + Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** Keep the optimistic edits visible across seeks and reloads of the work payload. */
export function useFrameSketches(data: WorkPayload | null, setData: Dispatch<SetStateAction<WorkPayload | null>>,
  versionId: string | null, viewId: string | undefined, frame: number, share: string | null,
  savedRevision: { current: number }, notify: () => void) {
  const queue = useRef<Change[]>([]);
  const saving = useRef(false);
  const [pending, setPending] = useState<Change[]>([]);
  const [error, setError] = useState('');
  const [redo, setRedo] = useState<Record<string, FrameSketch[]>>({});
  const key = viewId + ':' + frame;
  const sketches = useMemo(() => pending.reduce(apply, data?.sketches ?? []), [data?.sketches, pending]);
  const byView = useMemo(() => {
    const index = new Map<string, Map<number, FrameSketch[]>>();
    for (const s of sketches) {
      if (!index.has(s.viewId)) index.set(s.viewId, new Map());
      const frames = index.get(s.viewId)!;
      if (!frames.has(s.frame)) frames.set(s.frame, []);
      frames.get(s.frame)!.push(s);
    }
    return index;
  }, [sketches]);
  const at = (view: string | undefined, f: number) => byView.get(view ?? '')?.get(f) ?? [];
  const mine = at(viewId, frame).filter((s) => s.mine);
  const canEdit = !!data?.permissions.canComment && !!viewId && !!versionId;

  useEffect(() => {
    if (!pending.length) return;
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [pending.length]);

  async function flush() {
    if (saving.current) return;
    saving.current = true;
    setError('');
    try {
      while (queue.current.length) {
        const change = queue.current[0];
        const { versionId, viewId, frame, add, remove } = change;
        const json = { viewId, frame, add: add && { id: add.id, stroke: add.stroke }, remove };
        await api(withShare('/api/versions/' + versionId + '/sketches', share), {
          method: 'PUT', json, keepalive: JSON.stringify(json).length < 60000,
        });
        savedRevision.current++;
        setData((prev) => prev ? { ...prev, sketches: apply(prev.sketches, change) } : prev);
        queue.current.shift();
        setPending([...queue.current]);
      }
      notify();
    } catch (reason) {
      setError((reason as Error).message);
    } finally { saving.current = false; }
  }

  function enqueue(edit: Pick<Change, 'add' | 'remove'>) {
    if (!canEdit || !versionId || !viewId) return;
    queue.current.push({ versionId, viewId, frame, ...edit });
    setPending([...queue.current]);
    void flush();
  }

  return {
    frames: byView.get(viewId ?? '')?.keys() ?? [], strokes: (view: string | undefined, f: number) => at(view, f).map((s) => s.stroke),
    error, retry: flush, saving: !!pending.length,
    canUndo: canEdit && mine.length > 0, canRedo: canEdit && !!redo[key]?.length,
    add(stroke: Stroke) {
      if (!canEdit || !viewId) return;
      setRedo((prev) => ({ ...prev, [key]: [] }));
      enqueue({ add: { id: strokeId(), viewId, frame, mine: true, stroke } });
    },
    undo() {
      const last = mine.at(-1);
      if (!canEdit || !last) return;
      setRedo((prev) => ({ ...prev, [key]: [...(prev[key] ?? []), last] }));
      enqueue({ remove: [last.id] });
    },
    redo() {
      const last = redo[key]?.at(-1);
      if (!canEdit || !last) return;
      setRedo((prev) => ({ ...prev, [key]: prev[key].slice(0, -1) }));
      enqueue({ add: last });
    },
    clear() {
      if (!canEdit || !mine.length) return;
      if (mine.length > 1 && !confirm(frame + 'f에 내가 그린 스케치를 모두 지울까요?')) return;
      setRedo((prev) => ({ ...prev, [key]: [...mine].reverse() }));
      for (let i = 0; i < mine.length; i += 1000) enqueue({ remove: mine.slice(i, i + 1000).map((s) => s.id) });
    },
  };
}
