// Run after npm run build: node --test scripts/syncsketch-view.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import next from 'next';

test('importing a SyncSketch camera preserves the version, offsets notes and reuses the same view', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'frame-review-sync-'));
  Object.assign(process.env, { DATA_DIR: dir, SYNC_DISABLED: '1', NEXT_TELEMETRY_DISABLED: '1', NODE_ENV: 'production' });
  const sketchUrl = 'https://syncsketch.com/fixture.png';
  const originalFetch = globalThis.fetch;
  t.mock.method(globalThis, 'fetch', (input, init) => {
    if (String(input) !== sketchUrl) return originalFetch(input, init);
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aV1sAAAAASUVORK5CYII=', 'base64');
    return Promise.resolve(new Response(png, { headers: { 'content-type': 'image/png' } }));
  });
  const app = next({ dev: false, hostname: '127.0.0.1' });
  const handle = app.getRequestHandler();
  const video = await readFile(new URL('./fixtures/dash-v1.mp4', import.meta.url));
  const thumb = await readFile(new URL('./fixtures/dash-v1.jpg', import.meta.url));
  let downloads = 0;
  const server = createServer((req, res) => {
    if (req.url === '/clip.mp4') { downloads++; res.end(video); }
    else if (req.url === '/thumb.jpg') res.end(thumb);
    else if (req.url === '/missing.mp4') { res.statusCode = 404; res.end(); }
    else return handle(req, res);
  });
  t.after(async () => {
    server.close();
    server.closeAllConnections();
    await app.close();
    globalThis.__frameReviewDb?.close();
    await rm(dir, { recursive: true, force: true });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  process.env.SYNCSKETCH_TEST_ORIGINS = origin;
  await app.prepare();

  function client() {
    let cookie = '';
    return async (path, json, expected = 200) => {
      const r = await fetch(origin + '/api/' + path, { method: json ? 'POST' : 'GET',
        headers: { cookie, 'content-type': 'application/json' }, body: JSON.stringify(json) });
      if (r.headers.has('set-cookie')) cookie = r.headers.get('set-cookie').split(';')[0];
      const data = await r.json();
      assert.equal(r.status, expected, path + ' ' + (data.error ?? ''));
      return data;
    };
  }
  const api = client();
  const reader = client();
  await api('auth/signup', { email: 'owner@example.test', name: 'Owner', password: randomUUID() });
  await reader('auth/signup', { email: 'reader@example.test', name: 'Reader', password: randomUUID() });
  const projectId = (await api('projects', { name: 'Cameras' })).id;
  await api('projects/' + projectId + '/members', { email: 'reader@example.test', canUpload: false });
  const workId = (await api('projects/' + projectId + '/works', { name: 'Take' })).id;
  const route = 'import/syncsketch';
  const item = { id: 10, name: 'Front.mp4', video: [origin + '/clip.mp4'], thumb: origin + '/thumb.jpg', frames: 101 };
  const note = { id: 22, author: 'Reviewer', frame: 9, text: 'Front' };
  await api(route, { projectId, workId, versionId: '__new__', payload: { item, notes: [note] } });
  const read = () => api('works/' + workId);
  const before = await read();
  const versionId = before.versions[0].id;
  const target = { projectId, workId, versionId };
  const drawing = { ...note, id: 21, text: '', type: 'sketch', sketch: { url: sketchUrl, box: { x: 20, y: 10, width: 80, height: 40 } } };
  const payload = { item: { ...item, id: 11, name: 'Side.mp4' }, canvas: { width: 200, height: 100 },
    notes: [drawing, { ...note, text: 'Side' }, { ...note, id: 23, parentId: 22, text: 'Reply' }] };
  const params = { ...target, payload, newView: { name: 'Side', offset: 12 } };
  await reader(route, params, 403);
  await api(route, { ...params, payload: { item, notes: [note] } }, 409);
  await api(route, { ...params, versionId: '__new__' }, 400);
  await api(route, { ...params, newView: { name: 'Side', offset: -1 } }, 400);
  await api(route, { ...params, versionId: 'missing' }, 400);
  await api(route, { ...params, newView: { name: ' ' } }, 400);
  await api(route, { ...params, payload: { ...payload, item: { ...payload.item, video: [origin + '/missing.mp4'] } } }, 400);
  assert.deepEqual((await read()).versions, before.versions);
  const result = await api(route, params);
  assert.equal(result.videoImported, true);
  const after = await read();
  assert.equal(after.versions.length, 1);
  const [front, side] = after.versions[0].views;
  assert.deepEqual({ ...after.versions[0], views: [front] }, before.versions[0]);
  assert.deepEqual([side.name, side.offset, side.primary, side.hasThumb], ['Side', 12, false, true]);
  assert.equal(result.reviewUrl, '/p/' + projectId + '/w/' + workId + '?v=1&view=' + side.id + '&f=12');
  const feedback = after.feedback.find((f) => f.text === 'Side');
  assert.equal(feedback.viewId, side.id);
  assert.equal(feedback.frame, 21);
  assert.deepEqual([feedback.image.x, feedback.image.y, feedback.image.w, feedback.image.h], [0.1, 0.1, 0.4, 0.4]);
  assert.equal(after.feedback.find((f) => f.text === 'Reply').parentId, feedback.id);
  assert.equal(after.feedback.find((f) => f.text === 'Front').frame, 9);
  assert.equal((await api(route + '?item=11')).previous.viewId, side.id);
  await api(route, params, 409);
  await api(route, { ...params, payload: { ...payload, item: { ...item, id: 12 } } }, 409);
  payload.notes[1].text = 'Edited';
  payload.notes.push({ ...note, id: 24, frame: 100, text: 'Last' });
  const again = await reader(route, { ...target, payload });
  assert.equal(again.added, 1);
  assert.equal(again.videoImported, false);
  assert.equal(downloads, 2);
  const final = await read();
  assert.equal(final.versions[0].views.length, 2);
  assert.equal(final.feedback.length, 4);
  assert.equal(final.feedback.find((f) => f.id === feedback.id).text, 'Edited');
  assert.equal(final.feedback.find((f) => f.text === 'Last').frame, 112);
});
