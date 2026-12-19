import { test } from 'node:test';
import assert from 'node:assert/strict';
import { arrange, defaults, initialTree, movePanel, readWorkspace, resize, tabOrder, tabs } from '../components/review/workspace-layout.ts';

const start = initialTree(false, 1600, 960);
const split = movePanel(start, ['refs'], 'refs', 'bottom');

test('split an active tab from its own stack, merge, then reorder', () => {
  const { boxes, groups } = arrange(split, 1600, 960, 'closed');
  assert.equal(groups.length, 2);
  assert.equal(boxes.feedback, boxes.segments);
  assert.ok(boxes.refs.top >= boxes.feedback.height);
  const joined = movePanel(split, ['refs'], 'feedback', 'merge');
  assert.deepEqual(joined, start);
  const reordered = movePanel(joined, ['refs'], 'feedback', 'before');
  assert.deepEqual(tabOrder(reordered), ['refs', 'feedback', 'segments', 'paths']);
  assert.deepEqual(movePanel(reordered, ['refs'], 'paths', 'after'), start);
  assert.equal(movePanel(split, ['refs'], 'refs', 'top'), split);
});

test('moving a whole group and resizing leave every pane accessible', () => {
  const moved = movePanel(split, ['feedback', 'segments', 'paths'], 'stage', 'left');
  const layout = arrange(moved, 1600, 960, 'open');
  assert.equal(layout.boxes.feedback.left, 0);
  const divider = layout.dividers.find(d => d.box.left === layout.boxes.feedback.width);
  const adjusted = resize(moved, divider.split, .01);
  const { boxes } = arrange(adjusted, 1600, 960, 'open');
  assert.equal(boxes.feedback.width, divider.min);
  assert.deepEqual(tabOrder(adjusted).sort(), [...tabs].sort());
  const panes = [...new Set(Object.values(boxes))];
  assert.equal(panes.length, 4);
  for (const a of panes) {
    assert.ok(a.width > 0 && a.height > 0 && a.left + a.width <= 1600 && a.top + a.height <= 960);
    for (const b of panes) {
      if (a !== b) assert.ok(a.left + a.width <= b.left || b.left + b.width <= a.left ||
        a.top + a.height <= b.top || b.top + b.height <= a.top);
    }
  }
  assert.equal(arrange(adjusted, 500, 960, 'open'), null);
});

test('portrait layouts reclaim hidden preview space and allow a horizontal rail', () => {
  const tree = initialTree(true, 840, 1400);
  const closed = arrange(tree, 840, 1400, 'closed');
  assert.equal(closed.boxes.dock, undefined);
  assert.equal(closed.boxes.feedback.width, 840);
  const moved = movePanel(tree, 'dock', 'stage', 'bottom');
  const rail = arrange(moved, 840, 1400, 'rail');
  assert.equal(rail.boxes.dock.width, 840);
  assert.ok(rail.boxes.dock.height < arrange(moved, 840, 1400, 'open').boxes.dock.height);
  assert.equal(rail.dividers.length, 1);
});

test('saved layouts require valid ratios, one stage, one preview and every tab exactly once', () => {
  const stored = tree => JSON.stringify({ ...defaults, tree, viewBottom: true });
  assert.deepEqual(readWorkspace(stored(split)), { ...defaults, tree: split, viewBottom: true });
  for (const tree of [{ ...start, ratio: 1 }, { ...start, second: [] }, { ...start, first: 'stage' },
    { ...start, second: [...tabs, 'refs'] }, { ...start, second: [...tabs, 'other'] }]) {
    assert.equal(readWorkspace(stored(tree)), defaults);
  }
  assert.equal(readWorkspace('{'), defaults);
});
