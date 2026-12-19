import test from 'node:test';
import assert from 'node:assert/strict';
import { defaultReferenceFilters, filterReferences } from '../components/review/logic.ts';

const segment = (motionId, start, end, mergedFrom = []) => ({ motionId, name: motionId, start, end, mergedFrom });
const versions = [
  { id: 'v1', number: 1, segments: [segment('ready', 0, 9), segment('run', 10, 19), segment('stop', 20, 25)] },
  { id: 'v2', number: 2, segments: [segment('ready', 0, 14), segment('run', 15, 25, ['stop'])] },
];
const refs = [
  { id: 'global' }, { id: 'shared', motionId: 'run' }, { id: 'merged', motionId: 'stop' },
  { id: 'first', versionId: 'v1', motionId: 'run' }, { id: 'second', versionId: 'v2' },
  { id: 'zero', versionId: 'v1', frame: 0 }, { id: 'a', versionId: 'v1', frame: 10 },
  { id: 'b', versionId: 'v2', frame: 10 }, { id: 'end', versionId: 'v2', frame: 25 },
  { id: 'gap', versionId: 'v2', frame: 26 }, { id: 'old', versionId: 'v2', motionId: 'deleted' },
];
const list = (versionId, motionId, current = 'v2') =>
  filterReferences(versions, refs, current, { versionId, motionId }).items.map(item => item.id);

test('default follows the active version, while common, exact and all are independent of the player', () => {
  assert.deepEqual(filterReferences(versions, refs, 'v1', defaultReferenceFilters).items.map(r => r.id),
    ['global', 'shared', 'merged', 'first', 'zero', 'a']);
  assert.deepEqual(list('common', ''), ['global', 'shared', 'merged']);
  assert.deepEqual(list('v1', ''), ['first', 'zero', 'a']);
  assert.deepEqual(list('all', ''), refs.map(r => r.id));
  assert.deepEqual(list('all', 'general'), ['global', 'second']);
});

test('a motion uses the pose source version and includes the first and last frames', () => {
  assert.deepEqual(list('all', 'ready'), ['zero', 'b']);
  assert.deepEqual(list('v1', 'run'), ['first', 'a']);
  assert.deepEqual(list('v2', 'run'), ['end']);
  assert.deepEqual(list('v2', 'poses'), ['b', 'end', 'gap']);
  assert.deepEqual(list('all', 'unassigned'), ['gap', 'old']);
  assert.deepEqual(list('common', 'ready'), []);
});

test('common motion references follow merges and unavailable choices fall back safely', () => {
  assert.deepEqual(list('', 'run'), ['shared', 'merged', 'end']);
  assert.deepEqual(list('', 'run', 'v1'), ['shared', 'first', 'a']);
  const result = filterReferences([versions[0]], refs, 'v1', { versionId: 'v2', motionId: 'deleted' });
  assert.deepEqual(result.filters, defaultReferenceFilters);
  assert.ok(result.items.every(item => item.versionId !== 'v2'));
});
