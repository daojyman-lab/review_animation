import test from 'node:test';
import assert from 'node:assert/strict';
import { clipFrames, clipSeconds, markFrame, needsResync } from '../components/review/reference-playback.ts';

test('source marks include the out frame and round-trip through stored seconds', () => {
  const bounds = clipFrames(0, null, 10, 30);
  assert.deepEqual(bounds, { start: 0, end: 299 });
  const marks = markFrame(markFrame(bounds, 'start', 183), 'end', 185);
  const saved = clipSeconds(marks, 30);
  assert.deepEqual(saved, { start: 6.1, end: 6.2 });
  assert.deepEqual(clipFrames(saved.start, saved.end, 10, 30), marks);
  for (let frame = 0; frame <= 299; frame++) {
    const single = clipSeconds({ start: frame, end: frame }, 30);
    assert.deepEqual(clipFrames(single.start, single.end, 10, 30), { start: frame, end: frame });
  }
});

test('reversed marks and out-of-bounds metadata cannot make an empty loop', () => {
  assert.deepEqual(markFrame({ start: 2, end: 5 }, 'start', 9), { start: 9, end: 9 });
  assert.deepEqual(markFrame({ start: 2, end: 5 }, 'end', 0), { start: 0, end: 0 });
  assert.deepEqual(clipFrames(99, 100, 0.2, 30), { start: 5, end: 5 });
});

test('smooth sync ignores decoder jitter and avoids restarting a pending seek', () => {
  assert.equal(needsResync(20, 19, 18, false, 1000), false);
  assert.equal(needsResync(20, 19, 10, true, 1000), false);
  assert.equal(needsResync(20, 19, 10, false, 50), false);
  assert.equal(needsResync(20, 19, 10, false, 500), true);
  assert.equal(needsResync(20, 80, 81, false, 50), true);
  assert.equal(needsResync(20, null, 0, false, 50), true);
});
