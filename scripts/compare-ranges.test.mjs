// node --experimental-strip-types --test scripts/compare-ranges.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { alignedFrame, dragRange, fitRange, referenceBounds } from '../components/review/compare-ranges.ts';

const bounds = { start: 12, end: 112 };
const block = { start: 42, end: 63 };

test('camera blocks respect the available frames and ignore invalid or unrelated segments', () => {
  assert.deepEqual(fitRange(bounds, { start: 0, end: 25 }), { start: 12, end: 25 });
  assert.deepEqual(fitRange(bounds, { start: 115, end: 135 }), bounds);
  assert.deepEqual(fitRange(bounds, { start: NaN, end: 135 }), bounds);
  assert.deepEqual(fitRange(bounds, { start: 80, end: 80 }), { start: 80, end: 80 });
});

test('moving preserves the inclusive length at both edges, drawing works in either direction', () => {
  assert.deepEqual(dragRange(bounds, block, 'move', 52, 0), { start: 12, end: 33 });
  assert.deepEqual(dragRange(bounds, block, 'move', 52, 140), { start: 91, end: 112 });
  assert.deepEqual(dragRange(bounds, block, 'draw', 32, 0), { start: 12, end: 32 });
  assert.deepEqual(dragRange(bounds, block, 'draw', 32, 65), { start: 32, end: 65 });
  assert.deepEqual(dragRange(bounds, block, 'start', 42, 99), { start: 63, end: 63 });
  assert.deepEqual(dragRange(bounds, block, 'end', 63, 0), { start: 42, end: 42 });
});

test('a shorter block holds its final frame, then restarts with the master', () => {
  assert.deepEqual([0, 10, 11, 31, 32, 55, 10].map((frame) => alignedFrame(frame, 10, block)), [42, 42, 43, 63, 63, 63, 42]);
});

test('reference metadata is converted to an inclusive range without a phantom last frame', () => {
  assert.deepEqual(referenceBounds(101 / 30, 30), { start: 0, end: 100 });
  assert.deepEqual(referenceBounds(1.002, 30), { start: 0, end: 30 });
  assert.equal(referenceBounds(0, 30), null);
  assert.equal(referenceBounds(Infinity, 30), null);
});
