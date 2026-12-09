/**
 * In-memory "watch together" rooms, one per work. Everyone with the review open
 * keeps one Server-Sent Events stream; joined participants also receive the
 * presenter's playback state and everyone's live sketch ink. Lives on the same
 * Next server and port, so it works through a single tunnel without extra services.
 */

export type LiveMember = { id: string; name: string; presenter: boolean; guest: boolean };

type Client = {
  id: string;
  name: string;
  guest: boolean;
  joined: boolean;
  joinedAt: number;
  send: (event: string, data: unknown) => void;
  close: () => void;
};

type Room = { clients: Map<string, Client>; presenterId: string | null; state: unknown; ink: Map<string, unknown> };

const store = globalThis as unknown as { __frLiveRooms?: Map<string, Room> };
const rooms = store.__frLiveRooms ??= new Map<string, Room>();

function room(workId: string): Room {
  let value = rooms.get(workId);
  if (!value) { value = { clients: new Map(), presenterId: null, state: null, ink: new Map() }; rooms.set(workId, value); }
  return value;
}

function members(target: Room): LiveMember[] {
  return [...target.clients.values()].filter((client) => client.joined).sort((a, b) => a.joinedAt - b.joinedAt)
    .map((client) => ({ id: client.id, name: client.name, guest: client.guest, presenter: client.id === target.presenterId }));
}

function broadcastStatus(target: Room) {
  const list = members(target);
  for (const client of target.clients.values()) client.send('status', { members: list, presenterId: target.presenterId });
}

function toJoined(target: Room, event: string, data: unknown, exceptId?: string) {
  for (const client of target.clients.values()) if (client.joined && client.id !== exceptId) client.send(event, data);
}

function pickPresenter(target: Room) {
  if (target.presenterId && target.clients.get(target.presenterId)?.joined) return;
  const next = members(target)[0];
  target.presenterId = next?.id ?? null;
  if (!next) target.state = null;
}

export function connect(workId: string, client: Omit<Client, 'joined' | 'joinedAt'>) {
  const target = room(workId);
  target.clients.get(client.id)?.close();
  target.clients.set(client.id, { ...client, joined: false, joinedAt: 0 });
  client.send('hello', { members: members(target), presenterId: target.presenterId });
}

export function disconnect(workId: string, clientId: string, send?: Client['send']) {
  const target = rooms.get(workId);
  const client = target?.clients.get(clientId);
  if (!target || !client || (send && client.send !== send)) return;
  target.clients.delete(clientId);
  if (target.ink.delete(clientId)) toJoined(target, 'ink', { from: clientId, ink: null });
  if (client.joined) { pickPresenter(target); broadcastStatus(target); }
  if (target.clients.size === 0) rooms.delete(workId);
}

export type LiveAction =
  | { action: 'join'; name?: string }
  | { action: 'leave' }
  | { action: 'take' }
  | { action: 'state'; state: unknown }
  | { action: 'ink'; ink: unknown }
  | { action: 'changed' };

/** Returns false when the client has no open stream (it should reconnect). */
export function act(workId: string, clientId: string, input: LiveAction): boolean {
  const target = rooms.get(workId);
  const client = target?.clients.get(clientId);
  if (!target || !client) return false;
  switch (input.action) {
    case 'join': {
      if (input.name) client.name = input.name;
      if (!client.joined) { client.joined = true; client.joinedAt = Date.now(); }
      pickPresenter(target);
      broadcastStatus(target);
      if (target.state && target.presenterId !== client.id) client.send('state', { from: target.presenterId, state: target.state });
      for (const [from, ink] of target.ink) if (from !== client.id) client.send('ink', { from, ink });
      break;
    }
    case 'leave': {
      client.joined = false;
      if (target.ink.delete(clientId)) toJoined(target, 'ink', { from: clientId, ink: null });
      pickPresenter(target);
      broadcastStatus(target);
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
      for (const other of target.clients.values()) if (other.id !== client.id) other.send('changed', {});
      break;
    }
  }
  return true;
}
