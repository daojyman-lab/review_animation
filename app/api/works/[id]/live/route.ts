import { tokenFrom, workAccess } from '@/lib/access';
import { body, fail, handler } from '@/lib/http';
import { act, connect, disconnect, type LiveAction } from '@/lib/live';

export const dynamic = 'force-dynamic';

const CLIENT_ID = /^[a-zA-Z0-9-]{8,64}$/;

function clientId(value: unknown): string {
  return typeof value === 'string' && CLIENT_ID.test(value) ? value : fail(400, '잘못된 연결입니다.');
}

/** Server-Sent Events stream for one browser tab. */
export const GET = handler<{ id: string }>(async (request, { id }) => {
  const access = await workAccess(id, tokenFrom(request));
  const url = new URL(request.url);
  const client = clientId(url.searchParams.get('client'));
  const guestName = url.searchParams.get('name')?.trim().slice(0, 40) || '외부 리뷰어';
  const name = access.kind === 'member' ? access.user.name : guestName;
  const encoder = new TextEncoder();
  let cleanup = () => undefined as void;

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let open = true;
      const write = (chunk: string) => {
        if (!open) return;
        try { controller.enqueue(encoder.encode(chunk)); } catch { finish(); }
      };
      const send = (event: string, data: unknown) => write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      // Keeps proxies and tunnels (e.g. Cloudflare) from closing an idle stream.
      const ping = setInterval(() => write(': ping\n\n'), 15000);
      const finish = () => {
        if (!open) return;
        open = false;
        clearInterval(ping);
        disconnect(id, client, send);
        try { controller.close(); } catch { /* already closed */ }
      };
      cleanup = finish;
      request.signal.addEventListener('abort', finish);
      write('retry: 2000\n\n');
      connect(id, { id: client, name, guest: access.kind === 'guest', send, close: finish });
    },
    cancel() { cleanup(); },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      // no-transform stops gzip buffering in `next start`; X-Accel-Buffering for nginx-like proxies.
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  });
});

export const POST = handler<{ id: string }>(async (request, { id }) => {
  const access = await workAccess(id, tokenFrom(request));
  const input = await body<LiveAction & { client?: string; name?: string }>(request);
  const client = clientId(input.client);
  if (input.action === 'join') input.name = access.kind === 'member' ? access.user.name : (typeof input.name === 'string' && input.name.trim().slice(0, 40)) || undefined;
  if (!['join', 'leave', 'take', 'state', 'ink', 'changed'].includes(input.action)) fail(400, '알 수 없는 요청입니다.');
  if (JSON.stringify(input).length > 200_000) fail(413, '스케치가 너무 큽니다.');
  return { ok: act(id, client, input) };
});
