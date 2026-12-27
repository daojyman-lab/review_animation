// node --experimental-strip-types --test scripts/media-delivery.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { fileTag, planRange } from '../lib/http-range.ts';
import { copyMode, parsePackets, sameFrames } from '../lib/review-copy-plan.ts';

const tag = fileTag(1000, 1_700_000_000_123.4);
const plan = (headers) => planRange(new Headers(headers), 1000, tag);

test('the validator changes with the file size or modification time', () => {
  assert.match(tag, /^"[\w-]+"$/);
  assert.notEqual(tag, fileTag(1001, 1_700_000_000_123.4));
  assert.notEqual(tag, fileTag(1000, 1_700_000_000_124));
});

test('ranges cover open, bounded and suffix requests', () => {
  assert.deepEqual(plan({}), { status: 200 });
  assert.deepEqual(plan({ range: 'bytes=0-' }), { status: 206, start: 0, end: 999 });
  assert.deepEqual(plan({ range: 'bytes=10-19' }), { status: 206, start: 10, end: 19 });
  assert.deepEqual(plan({ range: 'bytes=990-5000' }), { status: 206, start: 990, end: 999 });
  assert.deepEqual(plan({ range: 'bytes=-100' }), { status: 206, start: 900, end: 999 });
  assert.deepEqual(plan({ range: 'bytes=-5000' }), { status: 206, start: 0, end: 999 });
  assert.deepEqual(plan({ range: 'bytes=1000-' }), { status: 416 });
});

test('cached files are reused only while the original bytes are unchanged', () => {
  assert.deepEqual(plan({ 'if-none-match': tag, range: 'bytes=0-' }), { status: 304 });
  assert.deepEqual(plan({ 'if-none-match': `"old", W/${tag}` }), { status: 304 });
  assert.deepEqual(plan({ 'if-none-match': '"old"' }), { status: 200 });
  assert.deepEqual(plan({ 'if-range': tag, range: 'bytes=5-' }), { status: 206, start: 5, end: 999 });
  assert.deepEqual(plan({ 'if-range': '"old"', range: 'bytes=5-' }), { status: 200 });
});

test('only heavy or sparsely keyed videos are encoded again', () => {
  const thirtySeconds = { frames: 900, fps: 30 };
  assert.equal(copyMode({ ...thirtySeconds, keyframes: 60, bytes: 20_000_000 }), 'remux');
  assert.equal(copyMode({ ...thirtySeconds, keyframes: 4, bytes: 20_000_000 }), 'encode');
  assert.equal(copyMode({ ...thirtySeconds, keyframes: 60, bytes: 75_000_000 }), 'encode');
});

test('a copy is accepted only when every frame keeps its time', () => {
  const listing = '#tb 0: 1/30\n#media_type 0: video\n0, -1, 0, 1, 90, 0x1\n0, 0, 2, 1, 50, 0x2, F=0x0\n0, 1, 1, 1, 40, 0x3, F=0x10\n0, 3, 3, 1, 90, 0x4\n';
  const { times, keyframes } = parsePackets(listing);
  assert.equal(keyframes, 2);
  assert.ok(sameFrames(times, [0, 1 / 30, 2 / 30, 3 / 30]));
  assert.equal(sameFrames(times, times.slice(1)), false);
  assert.equal(sameFrames(times, times.map((time) => time + 1 / 30)), false);
  assert.equal(sameFrames([], []), false);
});
