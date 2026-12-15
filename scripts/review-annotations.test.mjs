// Run after npm run build: node --test scripts/review-annotations.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID } from 'node:crypto';
import next from 'next';

test('range feedback and independent sketch ownership, retries and visibility', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'frame-review-ink-'));
  Object.assign(process.env, { DATA_DIR: dir, SYNC_DISABLED: '1', NEXT_TELEMETRY_DISABLED: '1', NODE_ENV: 'production' });
  const app = next({ dev: false, hostname: '127.0.0.1' });
  const handle = app.getRequestHandler();
  const video = await readFile(new URL('./fixtures/dash-v1.mp4', import.meta.url));
  const thumb = await readFile(new URL('./fixtures/dash-v1.jpg', import.meta.url));
  const server = createServer((req, res) => {
    if (req.url === '/clip.mp4') { res.end(video); }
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
    return async (path, json, expected = 200, method = json ? 'POST' : 'GET') => {
      const form = json instanceof FormData;
      const r = await fetch(origin + '/api/' + path, { method,
        headers: form ? { cookie } : { cookie, 'content-type': 'application/json' }, body: form ? json : JSON.stringify(json) });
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
  await api(route, { projectId, workId, versionId: '__new__', payload: { item, notes: [] } });
  const read = () => api('works/' + workId);
  const versionId = (await read()).versions[0].id;
  await api(route, { projectId, workId, versionId, newView: { name: 'Side', offset: 120 },
    payload: { item: { ...item, id: 11 }, notes: [] } });
  const [front, side] = (await read()).versions[0].views;
  const path = 'versions/' + versionId;
  const note = { viewId: side.id, text: 'Timing', frame: 183, endFrame: 185 };
  for (const invalid of [{ frame: 119 }, { frame: null }, { endFrame: 182 }, { endFrame: 221 }, { endFrame: 184.5 }, { viewId: front.id }]) {
    await api(path + '/feedback', { ...note, ...invalid }, 400);
  }
  const feedback = await api(path + '/feedback', note);
  const data = await read();
  assert.equal(data.feedback.length, 1);
  assert.deepEqual([data.feedback[0].frame, data.feedback[0].endFrame], [183, 185]);

  const id = 'sk_' + randomUUID().replaceAll('-', '');
  const stroke = { color: '#ff4d4f', width: 4, points: [[0.3, 0.2], [0.5, 0.6]] };
  const endpoint = path + '/sketches';
  const put = (edit, status = 200) => api(endpoint, { viewId: side.id, frame: 184, ...edit }, status, 'PUT');
  const add = { id, stroke };
  await put({ add, frame: 119 }, 400);
  await put({ add, frame: 221 }, 400);
  await put({ add, viewId: front.id }, 400);
  await put({ add });
  await put({ add }); // Retries do not duplicate a stroke.
  const saved = await read();
  assert.deepEqual(saved.sketches, [{ id, viewId: side.id, frame: 184, mine: true, stroke }]);
  assert.deepEqual(saved.feedback, data.feedback);
  await reader(endpoint, { viewId: side.id, frame: 184, remove: [id] }, 200, 'PUT');
  assert.equal((await reader('works/' + workId)).sketches[0].mine, false);
  await t.test('authors can edit a range comment and a reply, and delete only the intended reply', async () => {
    const root = 'feedback/' + feedback.id;
    const initial = data.feedback[0];
    assert.equal(initial.editedAt, null);
    const find = async (id) => (await read()).feedback.find((item) => item.id === id);
    await reader(root, { text: 'Other' }, 403, 'PATCH');
    await api(root, { text: '  ' }, 400, 'PATCH');
    await api(root, { text: 'x'.repeat(4001) }, 400, 'PATCH');
    await api(root, { text: ' Timing ' }, 200, 'PATCH');
    assert.deepEqual(await find(feedback.id), initial);

    const first = await reader(path + '/feedback', { parentId: feedback.id, text: 'First' });
    const second = await api(path + '/feedback', { parentId: feedback.id, text: 'Second' });
    await api(root, { text: 'New timing', originalText: initial.text }, 200, 'PATCH');
    const edited = await find(feedback.id);
    assert.ok(edited.editedAt >= initial.createdAt);
    assert.deepEqual(edited, { ...initial, text: 'New timing', editedAt: edited.editedAt });
    await api(root, { text: 'Stale edit', originalText: initial.text }, 409, 'PATCH');
    await api(root, { text: 'Invalid move', motionId: 'missing' }, 400, 'PATCH');
    assert.deepEqual(await find(feedback.id), edited);
    await api(root, { text: 'New timing', done: true }, 200, 'PATCH');
    assert.equal((await find(feedback.id)).done, true);
    await api(root, { done: false }, 200, 'PATCH');

    const reply = 'feedback/' + first.id;
    await api(reply, { text: 'Not the author' }, 403, 'PATCH');
    await reader(reply, { text: 'Edited reply' }, 200, 'PATCH');
    const updated = await find(first.id);
    assert.equal(updated.text, 'Edited reply');
    assert.equal(updated.parentId, feedback.id);
    assert.ok(updated.editedAt >= updated.createdAt);
    await reader('feedback/' + second.id + '?parentId=' + feedback.id, undefined, 403, 'DELETE');
    await api(root + '?parentId=' + feedback.id, undefined, 404, 'DELETE');
    await reader(reply + '?parentId=' + second.id, undefined, 404, 'DELETE');
    assert.equal((await read()).feedback.length, 3);
    await reader(reply + '?parentId=' + feedback.id, undefined, 200, 'DELETE');
    assert.equal(await find(first.id), undefined);
    assert.equal((await find(second.id)).text, 'Second');
    assert.deepEqual(await find(feedback.id), edited);
    assert.deepEqual((await read()).sketches, saved.sketches);
  });
  await api('feedback/' + feedback.id, undefined, 200, 'DELETE');
  assert.equal((await read()).sketches.length, 1);

  const share = (await api('projects/' + projectId + '/shares', { workIds: [workId] })).token;
  const guest = client(), other = client();
  const guestWork = 'works/' + workId + '?share=' + share;
  await t.test('frame poses persist, validate the timeline, and stay private before publication', async () => {
    const refs = 'works/' + workId + '/refs';
    const pose = (frame) => {
      const form = new FormData();
      form.set('file', new Blob([thumb], { type: 'image/jpeg' }), 'pose.jpg');
      form.set('versionId', versionId);
      form.set('frame', frame);
      return form;
    };
    for (const invalid of ['-1', '0.1', 'invalid', '110', '221']) await api(refs, pose(invalid), 400);
    const shared = pose('0');
    shared.delete('versionId');
    await api(refs, shared, 400);
    await guest(refs + '?share=' + share, pose('0'), 401);
    const original = (await api(refs, pose('0'))).id;
    const copy = (await api('refs/' + original, { frame: 183 })).id;
    const file = origin + '/api/refs/' + copy + '/file?share=' + share;
    assert.equal((await fetch(file)).status, 403);
    await api('refs/' + original, { frame: 221 }, 400, 'PATCH');
    assert.deepEqual((await read()).references.map(r => [r.versionId, r.frame]), [[versionId, 0], [versionId, 183]]);
    await api('refs/' + original, undefined, 200, 'DELETE');
    await api(path, { publish: true }, 200, 'PATCH');
    assert.deepEqual((await guest(guestWork)).references.map(r => r.frame), [183]);
    assert.deepEqual(Buffer.from(await (await fetch(file)).arrayBuffer()), thumb);
    await api('refs/' + copy, { frame: null, versionId: null }, 200, 'PATCH');
    assert.equal((await read()).references[0].frame, null);
  });
  const guestPath = endpoint + '?share=' + share;
  const mark = { viewId: side.id, frame: 184, add: { id: 'sk_' + randomUUID().replaceAll('-', ''), stroke: { ...stroke, opacity: 0.4 } } };
  await api('projects/' + projectId, { allowExternalFeedback: false, showTeamFeedback: false }, 200, 'PATCH');
  assert.deepEqual((await guest(guestWork)).sketches, []);
  await guest(guestPath, mark, 403, 'PUT');
  await api('projects/' + projectId, { allowExternalFeedback: true }, 200, 'PATCH');
  await guest(guestPath, mark, 200, 'PUT');
  assert.equal((await guest(guestWork)).sketches[0].mine, true);
  assert.equal((await other(guestWork)).sketches[0].mine, false);
  await other(guestPath, { viewId: side.id, frame: 184, remove: [mark.add.id] }, 200, 'PUT');
  await put({ remove: [id] });
  const final = await read();
  assert.equal(final.sketches.length, 1);
  assert.equal(final.sketches[0].stroke.opacity, 0.4);
  assert.equal(final.feedback.length, 0);
});
