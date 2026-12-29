// node --experimental-strip-types --test scripts/reference-visibility.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';
import { hasPreview, readVisibility, updateVisibility, visibilityKey, visibleReferences } from '../components/review/reference-visibility.ts';

const versions = [{ id: 'v1' }, { id: 'v2' }];
const refs = [
  { id: 'common' }, { id: 'other' }, { id: 'motion', motionId: 'run' },
  { id: 'first', versionId: 'v1' }, { id: 'second', versionId: 'v2' },
];
const visible = (version, choices, segment = null) =>
  visibleReferences(refs, version, segment, choices).map((item) => item.id);

test('pose visibility respects frame zero, the source version and individual hide choices', () => {
  const poses = [
    { id: 'global', frame: null },
    { id: 'a', versionId: 'v1', frame: 0 }, { id: 'b', versionId: 'v1', frame: 0 },
    { id: 'c', versionId: 'v1', frame: 183 }, { id: 'd', versionId: 'v2', frame: 183 },
  ];
  const at = (frame, version = 'v1') => visibleReferences(poses, version, null, { b: false, c: true }, frame).map(r => r.id);
  assert.deepEqual(at(0), ['global', 'a']);
  assert.deepEqual(at(1), ['global']);
  assert.deepEqual(at(183), ['global', 'c']);
  assert.deepEqual(at(183, 'v2'), ['global', 'd']);
  assert.deepEqual(at(0), ['global', 'a']);
});

test('common choices follow the reference, including after editing another version and reloading', () => {
  let choices = updateVisibility(refs, {}, 'common', false);
  choices = updateVisibility(refs, choices, 'second', false);
  assert.deepEqual(visible('v2', choices), ['other']);
  assert.deepEqual(visible('v1', choices), ['other', 'first']);
  choices = updateVisibility(refs, choices, 'first', false);
  choices = updateVisibility(refs, choices, 'other', false);
  const stored = { [visibilityKey('work')]: JSON.stringify(choices) };
  const restored = readVisibility('work', versions, (key) => JSON.parse(stored[key] ?? 'null'));
  assert.deepEqual(visible('v2', restored), []);
  assert.deepEqual(visible('v1', restored), []);
  assert.deepEqual(visible('v2', updateVisibility(refs, restored, 'other', true)), ['other']);
});

test('manual choices override motion defaults without bypassing version scope', () => {
  const merged = { motionId: 'jump', mergedFrom: ['run'] };
  assert.deepEqual(visible('v1', {}, merged), ['common', 'other', 'motion', 'first']);
  assert.deepEqual(visible('v1', { motion: false, second: true }, merged), ['common', 'other', 'first']);
  assert.deepEqual(visible('v2', { motion: true }), ['common', 'other', 'motion', 'second']);
});

test('legacy settings preserve hides on conflict until the next explicit choice', () => {
  const stored = {
    'work:dock:v1': { open: false, overrides: { common: false, first: false } },
    'work:dock:v2': { overrides: { common: true, motion: true, other: 'false' } },
  };
  const read = (key) => stored[key];
  const choices = readVisibility('work', versions, read);
  assert.deepEqual(choices, { common: false, first: false, motion: true });
  stored[visibilityKey('work')] = updateVisibility(refs, choices, 'common', true);
  assert.equal(readVisibility('work', versions, read).common, true);
  assert.deepEqual(readVisibility('another-work', versions, read), {});
});

test('the panel has a preview only for something it can actually show', () => {
  const blocked = { id: 'blocked', kind: 'link', embeddable: false };
  const page = { id: 'page', kind: 'link', embeddable: true };
  const clip = { id: 'clip', kind: 'video', motionId: 'run' };
  const pose = { id: 'pose', kind: 'image', versionId: 'v1', frame: 0 };
  const run = { motionId: 'run', mergedFrom: [] };
  assert.equal(hasPreview([], 'v1', null, {}), false);
  assert.equal(hasPreview([blocked], 'v1', null, {}), false);
  assert.equal(hasPreview([blocked, page], 'v1', null, {}), true);
  assert.equal(hasPreview([blocked, clip], 'v1', null, {}), false);
  assert.equal(hasPreview([blocked, clip], 'v1', run, {}), true);
  assert.equal(hasPreview([clip], 'v1', run, { clip: false }), false);
  assert.equal(hasPreview([pose], 'v1', null, {}), true);
  assert.equal(hasPreview([pose], 'v2', null, {}), false);
});
