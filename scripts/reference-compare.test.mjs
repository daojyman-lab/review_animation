import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanRefsView, clockLength, fillPanes, refTracks, setPane } from '../components/review/reference-compare.ts';
import { alignedFrame } from '../components/review/compare-ranges.ts';

const refs = [
  { id: 'a', kind: 'video', title: 'A', start: 1, end: 2 },
  { id: 'b', kind: 'youtube', title: 'B', start: null, end: null },
  { id: 'p', kind: 'image', title: 'P', start: null, end: null },
];
const view = { layout: '3c', ids: ['a', 'b', 'p'], cuts: [null, null, null] };

test('new panes take unused references and keep earlier choices', () => {
  assert.deepEqual(fillPanes(['b'], ['b', 'a', 'a', 'c'], 3), ['b', 'a', 'c']);
  assert.deepEqual(fillPanes([], ['a'], 2), ['a', null]);
  assert.deepEqual(fillPanes(['a', 'b', 'c'], ['d'], 2), ['a', 'b']);
  assert.deepEqual(fillPanes(['a', null], ['a', 'b'], 2), ['a', 'b']);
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
