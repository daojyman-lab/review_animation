import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanRefsView, clipId, clipSegments, clipView, clockLength, refTracks, resizePanes, setPane } from '../components/review/reference-compare.ts';
import { alignedFrame } from '../components/review/compare-ranges.ts';

const refs = [
  { id: 'a', kind: 'video', title: 'A', start: 1, end: 2 },
  { id: 'b', kind: 'youtube', title: 'B', start: null, end: null },
  { id: 'p', kind: 'image', title: 'P', start: null, end: null },
];
const view = { layout: '3c', ids: ['a', 'b', 'p'], cuts: [null, null, null] };

test('changing the layout keeps the shown panes and their ranges', () => {
  const cut = { start: 1, end: 4 };
  const two = { layout: '2h', ids: ['a', clipId('v1')], cuts: [cut, null] };
  const three = resizePanes(two, '3c', 3);
  assert.deepEqual(three, { layout: '3c', ids: ['a', 'view:v1', null], cuts: [cut, null, null] });
  assert.deepEqual(resizePanes(three, '2h', 2), two);
  assert.equal(clipView(two.ids[1]), 'v1');
  assert.equal(clipView('a'), null);
});

test('the longest range sets the clock and shorter clips hold their last frame', () => {
  const tracks = refTracks(view, refs, { a: 5, b: 3 }, 30);
  assert.deepEqual(tracks.map(t => [t.slot, t.range]), [['A', { start: 30, end: 59 }], ['B', { start: 0, end: 89 }]]);
  assert.equal(clockLength(tracks), 90);
  assert.equal(alignedFrame(10, 0, tracks[0].range), 40);
  assert.equal(alignedFrame(80, 0, tracks[0].range), 59);
  assert.equal(refTracks(view, refs, { a: 5 }, 30).length, 1);
  assert.equal(clockLength([]), 0);
});

test('the same clip can be compared with itself at different ranges', () => {
  const same = { layout: '2h', ids: ['b', 'b'], cuts: [{ start: 0, end: 9 }, { start: 20, end: 49 }] };
  const tracks = refTracks(same, refs, { b: 3 }, 30);
  assert.notEqual(tracks[0].key, tracks[1].key);
  assert.equal(clockLength(tracks), 30);
  assert.deepEqual(setPane(same, 1, 'a'), { layout: '2h', ids: ['b', 'a'], cuts: [{ start: 0, end: 9 }, null] });
});

test('stored screens drop deleted references and reject broken shapes', () => {
  const known = id => id !== 'b';
  assert.deepEqual(cleanRefsView({ ids: ['a', 'b'], cuts: [{ start: 1, end: 4 }, { start: 0, end: 2 }] }, 2, known),
    { ids: ['a', null], cuts: [{ start: 1, end: 4 }, null] });
  assert.equal(cleanRefsView({ ids: ['b', 'b'] }, 2, known), null);
  assert.equal(cleanRefsView({ ids: ['a'] }, 2, known), null);
  assert.equal(cleanRefsView({ ids: ['a'] }, 1, known), null);
  assert.equal(cleanRefsView(null, 2, known), null);
});

test('motions of a work clip line up with the shared clock', () => {
  const versions = [{ views: [{ id: 'v1', offset: 10 }], segments: [
    { motionId: 'm1', start: 0, end: 14 }, { motionId: 'm2', start: 15, end: 40 }, { motionId: 'm3', start: 60, end: 70 }] }];
  const tracks = [{ slot: 'A', range: { start: 0, end: 99 } }, { slot: 'B', range: { start: 2, end: 25 } }];
  assert.deepEqual(clipSegments(tracks, ['a', clipId('v1')], versions).map(s => [s.motionId, s.start, s.end]), [['m1', 0, 2], ['m2', 3, 23]]);
  assert.deepEqual(clipSegments(tracks, ['a', 'b'], versions), []);
});
