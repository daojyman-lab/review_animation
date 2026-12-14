// node --experimental-strip-types --test scripts/zoom.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { FIT, ZOOM_LEVELS, inkResolution, zoomBox } from '../components/review/zoom.ts';
import { feedbackAt, feedbackRange, frameLabel } from '../components/review/feedback-range.ts';

test('fit and zoom centre letterboxed pictures and cap drag at the picture edges', () => {
  const pan = { x: 1, y: -1 };
  assert.deepEqual(zoomBox(1000, 800, 2, FIT, pan), { w: 1000, h: 500, scale: 1, left: 0, top: 0 });
  assert.deepEqual(zoomBox(1000, 800, 2, ZOOM_LEVELS.indexOf(200), pan), { w: 1000, h: 500, scale: 2, left: 500, top: -100 });
  assert.deepEqual(zoomBox(1000, 800, .5, ZOOM_LEVELS.indexOf(125), pan), { w: 400, h: 800, scale: 1.25, left: 0, top: -100 });
  assert.equal(inkResolution({ w: 900, h: 500, scale: 1.5 }, 2), 3);
  assert.equal(inkResolution({ w: 2048, h: 1080, scale: 4 }, 2), 2);
});

test('range feedback includes both endpoints without moving single-frame or general feedback', () => {
  const bounds = { start: 12, end: 185 };
  const item = { frame: 183, endFrame: 185 };
  assert.equal(frameLabel(item), '183~185f');
  assert.deepEqual([182, 183, 184, 185, 186].map(f => feedbackAt(item, f)), [false, true, true, true, false]);
  assert.equal(feedbackAt({ frame: 0 }, 0), true);
  assert.equal(feedbackAt({ frame: null }, 0), false);
  for (const text of ['183~185', '183f - 185f', '183～185']) assert.deepEqual(feedbackRange(text, bounds), { start: 183, end: 185 });
  for (const text of ['11~12', '183~186', '185~183', '183', '183~', 'x', null]) assert.equal(feedbackRange(text, bounds), null);
});
