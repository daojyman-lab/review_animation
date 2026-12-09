import { tokenFrom, workAccess } from '@/lib/access';
import { body, fail, handler } from '@/lib/http';
import { act, poll, type LiveAction } from '@/lib/live';

export const dynamic = 'force-dynamic';

const CLIENT_ID = /^[a-zA-Z0-9-]{8,64}$/;
const ACTIONS = ['join', 'leave', 'bye', 'take', 'state', 'ink', 'changed'];

function clientId(value: unknown): string {
  return typeof value === 'string' && CLIENT_ID.test(value) ? value : fail(400, '잘못된 연결입니다.');
}

/** Long-poll for this tab's events (returns at once if any are queued, else within ~20s). */
export const GET = handler<{ id: string }>(async (request, { id }) => {
  const access = await workAccess(id, tokenFrom(request));
  const url = new URL(request.url);
  const client = clientId(url.searchParams.get('client'));
  const ack = Number(url.searchParams.get('ack')) || 0;
  const name = access.kind === 'member' ? access.user.name : url.searchParams.get('name')?.trim().slice(0, 40) || '외부 리뷰어';
  const events = await poll(id, { id: client, name, guest: access.kind === 'guest' }, ack, 20_000, request.signal);
  return new Response(JSON.stringify({ events }), {
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store, no-transform' },
  });
});

export const POST = handler<{ id: string }>(async (request, { id }) => {
  const access = await workAccess(id, tokenFrom(request));
  const input = await body<LiveAction & { client?: string; name?: string }>(request);
  const client = clientId(input.client);
  if (!ACTIONS.includes(input.action)) fail(400, '알 수 없는 요청입니다.');
  if (input.action === 'join') input.name = access.kind === 'member' ? access.user.name : (typeof input.name === 'string' && input.name.trim().slice(0, 40)) || undefined;
  if (JSON.stringify(input).length > 200_000) fail(413, '스케치가 너무 큽니다.');
  return { ok: act(id, client, input) };
});
