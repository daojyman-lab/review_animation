'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Stroke } from '@/lib/types';
import { withShare } from '../api';
import type { CompareCuts } from './compare-ranges';
import type { LayoutId } from './draw-toolbar';
import type { RefsPlayback, RefsView } from './reference-compare';

export type LiveMember = { id: string; name: string; presenter: boolean; guest: boolean };

/** One split-screen pane: a version/camera view, or a reference (`refId`), optionally synced to the main playhead. */
export type LivePane = { versionId: string; viewId: string | null; refId?: string | null; refSync?: boolean };

/** What the presenter broadcasts: followers mirror it. */
export type LiveState = {
  versionId: string;
  viewId: string;
  compare: LivePane | null;
  /** Split-screen layout and the extra panes (C, D) beyond the compare pane. Older clients omit these. */
  layout?: LayoutId;
  extra?: LivePane[];
  cuts?: CompareCuts | null;
  /** Set while the presenter compares references without the work video. Older clients omit it. */
  refs?: (RefsView & RefsPlayback) | null;
  motion: string | null;
  frame: number;
  playing: boolean;
  rate: number;
  loop: boolean;
};

/** A participant's not-yet-posted sketch, shown to everyone on the same frame. */
export type LiveInk = { versionId: string; viewId: string; frame: number; strokes: Stroke[] };

type Handlers = { onState: (state: LiveState) => void; onChanged: () => void };

function newId() {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) return crypto.randomUUID();
  return `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
}

/** Throttle with a trailing call so the last value always goes out. */
function throttled<T>(wait: number, fn: (value: T) => void) {
  let last = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pending: T;
  return (value: T) => {
    pending = value;
    const now = Date.now();
    if (timer) return;
    if (now - last >= wait) { last = now; fn(value); return; }
    timer = setTimeout(() => { timer = null; last = Date.now(); fn(pending); }, wait - (now - last));
  };
}

export function useLive(workId: string, shareToken: string | null, handlers: Handlers) {
  const [clientId] = useState(newId);
  const [online, setOnline] = useState(false);
  const [members, setMembers] = useState<LiveMember[]>([]);
  const [presenterId, setPresenterId] = useState<string | null>(null);
  const [joined, setJoined] = useState(false);
  const [ink, setInk] = useState<Record<string, LiveInk & { name: string }>>({});
  const joinedRef = useRef<string | false>(false);
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;
  /** Set when this tab grabbed control; until the server confirms, ignore the old presenter's in-flight updates. */
  const taking = useRef(0);

  const post = useCallback((payload: Record<string, unknown>) => {
    return fetch(withShare(`/api/works/${workId}/live`, shareToken), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ client: clientId, ...payload }), keepalive: payload.action === 'leave' || payload.action === 'bye',
    }).catch(() => undefined);
  }, [workId, shareToken, clientId]);

  useEffect(() => {
    let stopped = false;
    let controller: AbortController | null = null;
    let ack = 0;
    const handle = (event: string, data: Record<string, unknown>) => {
      if (event === 'hello' || event === 'status') {
        const status = data as { members: LiveMember[]; presenterId: string | null };
        setMembers(status.members);
        setPresenterId(status.presenterId);
        if (status.presenterId === clientId) taking.current = 0;
        // The server did not know this tab (first poll, or it restarted / forgot us): join again.
        if (event === 'hello' && joinedRef.current !== false) void post({ action: 'join', name: joinedRef.current });
      } else if (event === 'state') {
        if (taking.current && Date.now() - taking.current < 3000) return;
        taking.current = 0;
        handlersRef.current.onState(data.state as LiveState);
      } else if (event === 'ink') {
        const item = data as { from: string; name?: string; ink: LiveInk | null };
        setInk((current) => {
          const next = { ...current };
          if (item.ink) next[item.from] = { ...item.ink, name: item.name ?? current[item.from]?.name ?? '' }; else delete next[item.from];
          return next;
        });
      } else if (event === 'changed') handlersRef.current.onChanged();
    };
    (async () => {
      while (!stopped) {
        controller = new AbortController();
        try {
          const response = await fetch(withShare(`/api/works/${workId}/live?client=${clientId}&ack=${ack}`, shareToken), { cache: 'no-store', signal: controller.signal });
          if (!response.ok) throw new Error(String(response.status));
          const { events } = await response.json() as { events: { seq: number; event: string; data: Record<string, unknown> }[] };
          setOnline(true);
          for (const item of events) {
            if (item.event === 'hello') ack = 0;
            if (item.seq <= ack) continue;
            ack = item.seq;
            handle(item.event, item.data);
          }
        } catch {
          if (stopped) return;
          setOnline(false);
          await new Promise((resolve) => setTimeout(resolve, 1500));
        }
      }
    })();
    const bye = () => { void post({ action: 'bye' }); };
    window.addEventListener('pagehide', bye);
    return () => { stopped = true; window.removeEventListener('pagehide', bye); controller?.abort(); bye(); };
  }, [workId, shareToken, clientId, post]);

  const sendStateNow = useRef(throttled<LiveState>(50, (state) => void post({ action: 'state', state })));
  const sendInkNow = useRef(throttled<LiveInk | null>(50, (value) => void post({ action: 'ink', ink: value })));
  useEffect(() => {
    sendStateNow.current = throttled<LiveState>(50, (state) => void post({ action: 'state', state }));
    sendInkNow.current = throttled<LiveInk | null>(50, (value) => void post({ action: 'ink', ink: value }));
  }, [post]);

  const join = useCallback((name?: string | null) => {
    joinedRef.current = name ?? '';
    setJoined(true);
    void post({ action: 'join', name: name ?? undefined });
  }, [post]);

  const leave = useCallback(() => {
    joinedRef.current = false;
    setJoined(false);
    setInk({});
    void post({ action: 'leave' });
  }, [post]);

  const isPresenter = joined && presenterId === clientId;
  return {
    clientId, online, members, presenterId, joined, isPresenter, ink,
    presenter: members.find((member) => member.id === presenterId) ?? null,
    following: joined && !isPresenter,
    join, leave,
    /** Become the presenter: whoever touches the controls drives everyone's screen. */
    take: () => {
      if (!joined || isPresenter || (taking.current && Date.now() - taking.current < 1000)) return;
      taking.current = Date.now();
      void post({ action: 'take' });
    },
    sendState: (state: LiveState) => { if (isPresenter) sendStateNow.current(state); },
    sendInk: (value: LiveInk | null) => { if (joined) sendInkNow.current(value); },
    notifyChanged: () => void post({ action: 'changed' }),
  };
}

export type Live = ReturnType<typeof useLive>;
