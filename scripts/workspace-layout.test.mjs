import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addSlot, arrange, defaults, initialTree, movePanel, readWorkspace, removeSlot, resize, tabOrder, tabs } from '../components/review/workspace-layout.ts';

const start = initialTree(false, 1600, 960);
const split = movePanel(start, ['refs'], 'refs', 'bottom');

test('independent viewers stack beside the stage, survive moving, and close without removing tabs', () => {
  const one = addSlot(start, 'slot-1', 1540, 780, 'open', false);
  const two = addSlot(one, 'slot-2', 1540, 780, 'open', false);
  const { boxes, slots } = arrange(two, 1540, 780, 'open');
  assert.equal(slots.length, 2);
  assert.ok(boxes['slot-2'].top > boxes['slot-1'].top);
  assert.ok(boxes['slot-1'].left > boxes.stage.left);
  const moved = movePanel(two, 'slot-2', 'feedback', 'bottom');
  const left = movePanel(two, 'slot-2', 'stage', 'left');
  assert.deepEqual(arrange(left, 1540, 780, 'open').slots.map(s => s.id), ['slot-1', 'slot-2']);
  assert.equal(movePanel(moved, ['refs'], 'slot-1', 'merge'), moved);
  assert.equal(movePanel(moved, 'slot-1', 'refs', 'merge'), moved);
  assert.deepEqual(readWorkspace(JSON.stringify({ ...defaults, tree: moved })).tree, moved);
  assert.deepEqual(tabOrder(moved), tabs);
  assert.deepEqual(removeSlot(removeSlot(moved, 'slot-1'), 'slot-2'), start);
});

test('portrait viewers form a row and reject duplicates and unavailable space', () => {
  const base = initialTree(true, 840, 1350);
  const one = addSlot(base, 'slot-1', 840, 1350, 'open', true);
  const two = addSlot(one, 'slot-2', 840, 1350, 'open', true);
  const { boxes } = arrange(two, 840, 1350, 'open');
  assert.ok(boxes['slot-2'].left > boxes['slot-1'].left);
  assert.ok(boxes['slot-1'].top > boxes.stage.top);
  assert.equal(addSlot(one, 'slot-1', 840, 1350, 'open', true), null);
  assert.equal(addSlot(base, 'slot-1', 375, 500, 'closed', true), null);
  const saved = JSON.stringify({ ...defaults, tree: two });
  assert.equal(readWorkspace(saved.replace('slot-2', 'slot-1')), defaults);
  assert.equal(readWorkspace(saved.replace('slot-2', 'slot-other')), defaults);
});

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

test('layouts reclaim the space of a closed or folded reference preview', () => {
  const tree = initialTree(true, 840, 1400);
  const closed = arrange(tree, 840, 1400, 'closed');
  assert.equal(closed.boxes.dock, undefined);
  assert.equal(closed.boxes.feedback.width, 840);
  const moved = movePanel(tree, 'dock', 'stage', 'bottom');
  const folded = arrange(moved, 840, 1400, 'closed');
  assert.equal(folded.boxes.dock, undefined);
  assert.equal(folded.dividers.length, 1);
  assert.ok(folded.boxes.stage.height > arrange(moved, 840, 1400, 'open').boxes.stage.height);
  const side = arrange(start, 1600, 960, 'closed');
  assert.equal(side.boxes.stage.width + side.boxes.feedback.width + 6, 1600);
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
