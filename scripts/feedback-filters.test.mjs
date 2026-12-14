import test from 'node:test';
import assert from 'node:assert/strict';
import { filterFeedback, defaultFeedbackFilters } from '../components/review/logic.ts';

const segment = (motionId, start, end, mergedFrom = []) => ({ motionId, name: motionId, start, end, mergedFrom });
const v1 = { id: 'v1', number: 1, segments: [segment('windup', 0, 9), segment('hit', 10, 19), segment('hold', 20, 29)] };
const v2 = { id: 'v2', number: 2, segments: [segment('windup', 0, 14), segment('hit', 15, 29, ['hold'])] };
const note = (id, versionId, frame, extra) => ({ id, versionId, frame, done: false, createdAt: 0, ...extra });
const notes = [
  note('general', 'v1', null),
  note('crossing', 'v1', 8, { endFrame: 10, motionId: 'windup' }),
  note('reply', 'v1', null, { parentId: 'crossing' }),
  note('complete', 'v1', 12, { done: true }),
  note('gap', 'v1', 30),
  note('deleted', 'v1', null, { motionId: 'missing' }),
  note('later', 'v2', 12),
  note('merged', 'v2', null, { motionId: 'hold' }),
];
const filter = (changes = {}, versions = [v1, v2]) => filterFeedback(versions, notes, { ...defaultFeedbackFilters, ...changes });
const ids = (result) => result.groups.flatMap(group => group.items.map(item => item.id));

test('all accessible versions include completed, general and unlinked notes once, with replies nested', () => {
  const all = filter();
  assert.deepEqual(ids(all), ['later', 'merged', 'general', 'deleted', 'crossing', 'complete', 'gap']);
  assert.equal(all.openCount, 6);
  assert.deepEqual(all.replies.get('crossing').map(r => r.id), ['reply']);
  assert.deepEqual(ids(filter({ versionId: 'v1' }, [v2])), ['later', 'merged']);
  assert.deepEqual(ids(filter({ motionId: 'general' })), ['general']);
  assert.deepEqual(ids(filter({ motionId: 'unassigned' })), ['deleted', 'gap']);
});

test('version, segment and status combine using each source version’s own frame boundaries', () => {
  assert.deepEqual(ids(filter({ motionId: 'windup' })), ['later', 'crossing']);
  assert.deepEqual(ids(filter({ motionId: 'hit' })), ['merged', 'crossing', 'complete']);
  const scoped = { versionId: 'v1', motionId: 'hit' };
  assert.deepEqual(ids(filter({ ...scoped, status: 'open' })), ['crossing']);
  const done = filter({ ...scoped, status: 'done' });
  assert.deepEqual(ids(done), ['complete']);
  assert.equal(done.openCount, 1);
  assert.deepEqual(ids(filter({ versionId: 'v2', motionId: 'hit', status: 'done' })), []);
  assert.equal(filter({ versionId: 'v2', motionId: 'missing' }).filters.motionId, '');
});
