'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Stroke } from '@/lib/types';
import { withShare } from '../api';

export type LiveMember = { id: string; name: string; presenter: boolean; guest: boolean };

/** What the presenter broadcasts: followers mirror it. */
export type LiveState = {
  versionId: string;
  viewId: string;
  compare: { versionId: string; viewId: string | null } | null;
  motion: string | null;
  frame: number;
  playing: boolean;
  rate: number;
  loop: boolean;
};

/** A participant's not-yet-posted sketch, shown to everyone on the same frame. */
export type LiveInk = { versionId: string; viewId: string; frame: number; strokes: Stroke[] };

type Handlers = { onState: (state: LiveState, force?: boolean) => void; onChanged: () => void };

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
  const [following, setFollowing] = useState(true);
  const [ink, setInk] = useState<Record<string, LiveInk & { name: string }>>({});
  const joinedRef = useRef<string | false>(false);
  const handlersRef = useRef(handlers);
  handlersRef.current = handlers;
  const lastState = useRef<LiveState | null>(null);

  const post = useCallback((payload: Record<string, unknown>) => {
    return fetch(withShare(`/api/works/${workId}/live`, shareToken), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ client: clientId, ...payload }), keepalive: payload.action === 'leave',
    }).catch(() => undefined);
  }, [workId, shareToken, clientId]);

  useEffect(() => {
    const source = new EventSource(withShare(`/api/works/${workId}/live?client=${clientId}`, shareToken));
    const status = (event: MessageEvent) => {
      const data = JSON.parse(event.data) as { members: LiveMember[]; presenterId: string | null };
      setMembers(data.members);
      setPresenterId(data.presenterId);
    };
    source.addEventListener('hello', (event) => {
      setOnline(true);
      status(event as MessageEvent);
      // After a reconnect the server forgot us: join again.
      if (joinedRef.current !== false) void post({ action: 'join', name: joinedRef.current });
    });
    source.addEventListener('status', status);
    source.addEventListener('state', (event) => {
      const data = JSON.parse((event as MessageEvent).data) as { state: LiveState };
      lastState.current = data.state;
      handlersRef.current.onState(data.state);
    });
    source.addEventListener('ink', (event) => {
      const data = JSON.parse((event as MessageEvent).data) as { from: string; name?: string; ink: LiveInk | null };
      setInk((current) => {
        const next = { ...current };
        if (data.ink) next[data.from] = { ...data.ink, name: data.name ?? current[data.from]?.name ?? '' }; else delete next[data.from];
        return next;
      });
    });
    source.addEventListener('changed', () => handlersRef.current.onChanged());
    source.onerror = () => setOnline(false);
    const leave = () => { if (joinedRef.current !== false) void post({ action: 'leave' }); };
    window.addEventListener('pagehide', leave);
    return () => { window.removeEventListener('pagehide', leave); leave(); source.close(); };
  }, [workId, shareToken, clientId, post]);

  const sendStateNow = useRef(throttled<LiveState>(120, (state) => void post({ action: 'state', state })));
  const sendInkNow = useRef(throttled<LiveInk | null>(60, (value) => void post({ action: 'ink', ink: value })));
  useEffect(() => {
    sendStateNow.current = throttled<LiveState>(120, (state) => void post({ action: 'state', state }));
    sendInkNow.current = throttled<LiveInk | null>(60, (value) => void post({ action: 'ink', ink: value }));
  }, [post]);

  const join = useCallback((name?: string | null) => {
    joinedRef.current = name ?? '';
    setJoined(true);
    setFollowing(true);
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
    following: joined && !isPresenter && following,
    join, leave,
    take: () => { setFollowing(true); void post({ action: 'take' }); },
    follow: () => { setFollowing(true); if (lastState.current) handlersRef.current.onState(lastState.current, true); },
    unfollow: () => setFollowing(false),
    sendState: (state: LiveState) => { if (isPresenter) sendStateNow.current(state); },
    sendInk: (value: LiveInk | null) => { if (joined) sendInkNow.current(value); },
    notifyChanged: () => void post({ action: 'changed' }),
  };
}

export type Live = ReturnType<typeof useLive>;
