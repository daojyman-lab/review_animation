/**
 * In-memory "watch together" rooms, one per work. Every open review tab long-polls
 * for events; joined participants also receive the presenter's playback state and
 * everyone's live sketch ink. Long-polling (plain request/response) passes through
 * any proxy or tunnel without buffering, on the same Next server and port.
 */

export type LiveMember = { id: string; name: string; presenter: boolean; guest: boolean };
export type LiveEvent = { seq: number; event: string; data: unknown };

type Client = {
  id: string;
  name: string;
  guest: boolean;
  joined: boolean;
  joinedAt: number;
  seq: number;
  queue: LiveEvent[];
  waiter: (() => void) | null;
  lastSeen: number;
};

type Room = { clients: Map<string, Client>; presenterId: string | null; state: unknown; ink: Map<string, unknown> };

/** A tab that has not polled for this long is gone (closed, slept, lost network). */
const GONE_AFTER = 30_000;
/** Events where only the newest one matters; older queued copies are dropped. */
const LATEST_ONLY = new Set(['state', 'status']);

const store = globalThis as unknown as { __frLive?: { rooms: Map<string, Room>; sweeper?: ReturnType<typeof setInterval> } };
const live = store.__frLive ??= { rooms: new Map<string, Room>() };
const rooms = live.rooms;

live.sweeper ??= setInterval(() => {
  const now = Date.now();
  for (const [workId, target] of rooms) {
    for (const client of target.clients.values()) if (!client.waiter && now - client.lastSeen > GONE_AFTER) remove(workId, client.id);
  }
}, 10_000);
live.sweeper.unref?.();

function room(workId: string): Room {
  let value = rooms.get(workId);
  if (!value) { value = { clients: new Map(), presenterId: null, state: null, ink: new Map() }; rooms.set(workId, value); }
  return value;
}

function send(client: Client, event: string, data: unknown) {
  if (LATEST_ONLY.has(event)) client.queue = client.queue.filter((item) => item.event !== event);
  else if (event === 'ink') {
    const from = (data as { from?: string }).from;
    client.queue = client.queue.filter((item) => item.event !== 'ink' || (item.data as { from?: string }).from !== from);
  }
  client.queue.push({ seq: ++client.seq, event, data });
  if (client.queue.length > 200) client.queue.splice(0, client.queue.length - 200);
  const wake = client.waiter;
  client.waiter = null;
  wake?.();
}

function members(target: Room): LiveMember[] {
  return [...target.clients.values()].filter((client) => client.joined).sort((a, b) => a.joinedAt - b.joinedAt)
    .map((client) => ({ id: client.id, name: client.name, guest: client.guest, presenter: client.id === target.presenterId }));
}

function broadcastStatus(target: Room) {
  const data = { members: members(target), presenterId: target.presenterId };
  for (const client of target.clients.values()) send(client, 'status', data);
}

function toJoined(target: Room, event: string, data: unknown, exceptId?: string) {
  for (const client of target.clients.values()) if (client.joined && client.id !== exceptId) send(client, event, data);
}

function pickPresenter(target: Room) {
  if (target.presenterId && target.clients.get(target.presenterId)?.joined) return;
  const next = members(target)[0];
  target.presenterId = next?.id ?? null;
  if (!next) target.state = null;
}

function remove(workId: string, clientId: string) {
  const target = rooms.get(workId);
  const client = target?.clients.get(clientId);
  if (!target || !client) return;
  target.clients.delete(clientId);
  client.waiter?.();
  if (target.ink.delete(clientId)) toJoined(target, 'ink', { from: clientId, ink: null });
  if (client.joined) { pickPresenter(target); broadcastStatus(target); }
  if (target.clients.size === 0) rooms.delete(workId);
}

/**
 * Long-poll: returns queued events newer than `ack`, waiting up to `waitMs` for one.
 * An unknown client (new tab, or forgotten after a restart) gets a `hello` first.
 */
export async function poll(workId: string, input: { id: string; name: string; guest: boolean }, ack: number, waitMs: number, signal: AbortSignal): Promise<LiveEvent[]> {
  const target = room(workId);
  let client = target.clients.get(input.id);
  if (!client) {
    client = { ...input, joined: false, joinedAt: 0, seq: 0, queue: [], waiter: null, lastSeen: Date.now() };
    target.clients.set(input.id, client);
    send(client, 'hello', { members: members(target), presenterId: target.presenterId });
    ack = 0;
  }
  client.lastSeen = Date.now();
  client.queue = client.queue.filter((item) => item.seq > ack);
  if (!client.queue.length) {
    client.waiter?.();
    let done = () => undefined as void;
    await new Promise<void>((resolve) => {
      done = () => { clearTimeout(timer); signal.removeEventListener('abort', done); resolve(); };
      const timer = setTimeout(done, waitMs);
      signal.addEventListener('abort', done);
      client!.waiter = done;
    });
    if (client.waiter === done) client.waiter = null;
  }
  client.lastSeen = Date.now();
  return [...client.queue];
}

export type LiveAction =
  | { action: 'join'; name?: string }
  | { action: 'leave' }
  | { action: 'bye' }
  | { action: 'take' }
  | { action: 'state'; state: unknown }
  | { action: 'ink'; ink: unknown }
  | { action: 'changed' };

/** Returns false when the server does not know this tab yet (it should poll first). */
export function act(workId: string, clientId: string, input: LiveAction): boolean {
  const target = rooms.get(workId);
  const client = target?.clients.get(clientId);
  if (!target || !client) return false;
  client.lastSeen = Date.now();
  switch (input.action) {
    case 'join': {
      if (input.name) client.name = input.name;
      if (!client.joined) { client.joined = true; client.joinedAt = Date.now(); }
      pickPresenter(target);
      broadcastStatus(target);
      if (target.state && target.presenterId !== client.id) send(client, 'state', { from: target.presenterId, state: target.state });
      for (const [from, ink] of target.ink) if (from !== client.id) send(client, 'ink', { from, name: target.clients.get(from)?.name ?? '', ink });
      break;
    }
    case 'leave': {
      client.joined = false;
      if (target.ink.delete(clientId)) toJoined(target, 'ink', { from: clientId, ink: null });
      pickPresenter(target);
      broadcastStatus(target);
      break;
    }
    case 'bye': {
      remove(workId, clientId);
      break;
    }
    case 'take': {
      if (!client.joined) return true;
      target.presenterId = client.id;
      broadcastStatus(target);
      break;
    }
    case 'state': {
      if (!client.joined || target.presenterId !== client.id) return true;
      target.state = input.state;
      toJoined(target, 'state', { from: client.id, state: input.state }, client.id);
      break;
    }
    case 'ink': {
      if (!client.joined) return true;
      if (input.ink) target.ink.set(client.id, input.ink); else target.ink.delete(client.id);
      toJoined(target, 'ink', { from: client.id, name: client.name, ink: input.ink ?? null }, client.id);
      break;
    }
    case 'changed': {
      for (const other of target.clients.values()) if (other.id !== client.id) send(other, 'changed', {});
      break;
    }
  }
  return true;
}
