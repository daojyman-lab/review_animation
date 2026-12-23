import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { webStatus } from './prepare-web.mjs';

test('only the same production build can be reused for sharing', async () => {
  let page = '<title>프레임 리뷰</title>current-build';
  const server = createServer((_, response) => {
    response.setHeader('Connection', 'close');
    response.end(page);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  try {
    assert.equal(await webStatus(port, 'current-build'), 'ready');
    assert.equal(await webStatus(port, ''), 'occupied');
    assert.equal(await webStatus(port, 'another-build'), 'occupied');
    page = '<title>프레임 리뷰</title>hmr-client';
    assert.equal(await webStatus(port, 'current-build'), 'occupied');
    page = '<title>Something else</title>current-build';
    assert.equal(await webStatus(port, 'current-build'), 'occupied');
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
  assert.equal(await webStatus(port, 'current-build'), 'free');
});
