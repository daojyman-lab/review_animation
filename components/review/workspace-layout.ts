export const tabs = ['feedback', 'segments', 'paths', 'refs'] as const;
export type Tab = typeof tabs[number];
export type Slot = `slot-${number}`;
export type Panel = 'dock' | Slot | Tab[];
export type Area = 'stage' | 'dock' | Slot | Tab;
export type Leaf = 'stage' | Panel;
export type Edge = 'left' | 'right' | 'top' | 'bottom';
export type Drop = Edge | 'merge' | 'before' | 'after';
export type Split = { axis: 'x' | 'y'; ratio: number; first: Tree; second: Tree };
export type Tree = Leaf | Split;
export type Workspace = { tree: Tree | null; sketchBottom: boolean; viewBottom: boolean };
export const defaults: Workspace = { tree: null, sketchBottom: false, viewBottom: false };
export type Box = { left: number; top: number; width: number; height: number };
export type Divider = { split: Split; box: Box; start: number; length: number; min: number; max: number };
export type DockState = 'closed' | 'rail' | 'open';
const GAP = 6;

export function isSplit(node: Tree): node is Split {
  return typeof node === 'object' && !Array.isArray(node);
}

export function initialTree(vertical: boolean, width: number, height: number): Tree {
  const group = [...tabs];
  return vertical
    ? { axis: 'y', ratio: Math.min(.59, (width * .5625 + 160) / height), first: 'stage',
        second: { axis: 'x', ratio: .4, first: 'dock', second: group } }
    : { axis: 'x', ratio: Math.max(.5, 1 - 360 / width), first: {
        axis: 'x', ratio: Math.max(.52, 1 - 300 / Math.max(1, width - 360)), first: 'stage', second: 'dock',
      }, second: group };
}

export function tabOrder(node: Tree): Tab[] {
  if (isSplit(node)) return [...tabOrder(node.first), ...tabOrder(node.second)];
  return Array.isArray(node) ? node : [];
}

export function isSlot(value: unknown): value is Slot {
  return typeof value === 'string' && /^slot-\d+$/.test(value);
}

export function removeSlot(tree: Tree, id: Slot): Tree {
  if (!isSplit(tree)) return tree;
  if (tree.first === id) return tree.second;
  if (tree.second === id) return tree.first;
  return { ...tree, first: removeSlot(tree.first, id), second: removeSlot(tree.second, id) };
}

export function readWorkspace(text: string | null): Workspace {
  if (!text) return defaults;
  try {
    const value = JSON.parse(text);
    const keys = new Set<string>(['stage', 'dock', ...tabs]);
    const slots = new Set<Slot>();
    function valid(node: Tree, depth = 0): boolean {
      if (!node || depth > 32) return false;
      if (isSplit(node)) return (node.axis === 'x' || node.axis === 'y') && Number.isFinite(node.ratio) &&
        node.ratio > 0 && node.ratio < 1 && valid(node.first, depth + 1) && valid(node.second, depth + 1);
      if (Array.isArray(node)) return node.length > 0 && node.every(t => tabs.includes(t) && keys.delete(t));
      if (isSlot(node)) {
        if (slots.has(node)) return false;
        slots.add(node);
        return true;
      }
      return (node === 'stage' || node === 'dock') && keys.delete(node);
    }
    if (typeof value.sketchBottom !== 'boolean' || typeof value.viewBottom !== 'boolean' ||
        (value.tree !== null && (!valid(value.tree) || keys.size))) return defaults;
    return { tree: value.tree, sketchBottom: value.sketchBottom, viewBottom: value.viewBottom };
  } catch { return defaults; }
}

export function resize(node: Tree, split: Split, ratio: number): Tree {
  if (!isSplit(node)) return node;
  if (node === split) return { ...split, ratio };
  return { ...node, first: resize(node.first, split, ratio), second: resize(node.second, split, ratio) };
}

// Move a complete stack, an individual tab, or the pinned reference previews.
// Identify the destination before pruning: a tab can split off its own stack.
export function movePanel(tree: Tree, source: Panel, target: Area, zone: Drop): Tree {
  const moving = new Set<Area>(Array.isArray(source) ? source : [source]);
  const join = zone === 'merge' || zone === 'before' || zone === 'after';
  if (join && (target === 'stage' || target === 'dock' || isSlot(target) || !Array.isArray(source) || moving.has(target))) return tree;
  let placed = false;
  function visit(node: Tree): Tree | null {
    if (isSplit(node)) {
      const first = visit(node.first), second = visit(node.second);
      if (!first || !second) return first ?? second;
      return { ...node, first, second };
    }
    const hit = Array.isArray(node) ? node.some(id => id === target) : node === target;
    const rest = Array.isArray(node) ? node.filter(t => !moving.has(t)) : moving.has(node) ? null : node;
    if (!rest || !rest.length) return null;
    if (!hit) return rest;
    placed = true;
    if (join && Array.isArray(rest) && Array.isArray(source)) {
      const index = zone === 'merge' ? rest.length : rest.findIndex(id => id === target) + Number(zone === 'after');
      return [...rest.slice(0, index), ...source, ...rest.slice(index)];
    }
    const before = zone === 'top' || zone === 'left';
    const share = rest === 'stage' ? .34 : .5;
    return { axis: zone === 'left' || zone === 'right' ? 'x' : 'y', ratio: before ? share : 1 - share,
      first: before ? source : rest, second: before ? rest : source };
  }
  const next = visit(tree);
  return placed && next ? next : tree;
}

export function arrange(tree: Tree, width: number, height: number, dock: DockState) {
  const slots: { id: Slot; box: Box }[] = [];
  const groups: { tabs: Tab[]; box: Box }[] = [];
  const dividers: Divider[] = [];
  const boxes: Partial<Record<Area, Box>> = {};
  function measure(node: Tree, parent: 'x' | 'y' = 'x'): { w: number; h: number; fixed?: boolean } {
    if (node === 'stage') return { w: 300, h: 238 };
    if (isSlot(node)) return { w: 220, h: 176 };
    if (node === 'dock') {
      if (dock === 'closed') return { w: 0, h: 0 };
      if (dock === 'rail') return { w: parent === 'x' ? 32 : 120, h: parent === 'x' ? 90 : 34, fixed: true };
      return { w: 218, h: 142 };
    }
    if (Array.isArray(node)) return { w: 286, h: 184 };
    const a = measure(node.first, node.axis), b = measure(node.second, node.axis);
    if (!a.w || !b.w) return a.w ? a : b;
    return node.axis === 'x' ? { w: a.w + GAP + b.w, h: Math.max(a.h, b.h) }
      : { w: Math.max(a.w, b.w), h: a.h + GAP + b.h };
  }
  function place(node: Tree, box: Box) {
    if (!isSplit(node)) {
      if (Array.isArray(node)) {
        groups.push({ tabs: node, box });
        node.forEach(t => { boxes[t] = box; });
      } else {
        boxes[node] = box;
        if (isSlot(node)) slots.push({ id: node, box });
      }
      return;
    }
    const a = measure(node.first, node.axis), b = measure(node.second, node.axis);
    if (!a.w || !b.w) { place(a.w ? node.first : node.second, box); return; }
    const x = node.axis === 'x';
    const start = x ? box.left : box.top;
    const length = (x ? box.width : box.height) - GAP;
    const min = x ? a.w : a.h, max = length - (x ? b.w : b.h);
    const cut = a.fixed ? min : b.fixed ? max : Math.max(min, Math.min(max, Math.round(length * node.ratio)));
    const slice = (offset: number, size: number) => x
      ? { ...box, left: start + offset, width: size } : { ...box, top: start + offset, height: size };
    place(node.first, slice(0, cut));
    place(node.second, slice(cut + GAP, length - cut));
    if (!a.fixed && !b.fixed) dividers.push({ split: node, box: slice(cut, GAP), start, length, min, max });
  }
  const min = measure(tree);
  if (min.w > width || min.h > height) return null;
  place(tree, { left: 0, top: 0, width, height });
  // Keep viewer numbers and DOM order stable when a panel crosses another one.
  slots.sort((a, b) => Number(a.id.slice(5)) - Number(b.id.slice(5)));
  return { boxes, groups, slots, dividers };
}

// Prefer a column of viewers beside the video, or a row below it in portrait.
// Split the largest existing viewer first so adding a panel keeps the stage usable.
export function addSlot(tree: Tree, id: Slot, width: number, height: number, dock: DockState, vertical: boolean) {
  const layout = arrange(tree, width, height, dock);
  if (!layout || layout.boxes[id]) return null;
  const targets: Area[] = layout.slots
    .sort((a, b) => b.box.width * b.box.height - a.box.width * a.box.height)
    .map(slot => slot.id);
  targets.push('stage', ...layout.groups.map(group => group.tabs[0]));
  if (dock === 'open') targets.push('dock');
  for (const target of targets) {
    const box = layout.boxes[target]!;
    const horizontal = target === 'stage' ? !vertical : box.width > box.height * 1.25;
    const edges: Edge[] = horizontal ? ['right', 'bottom'] : ['bottom', 'right'];
    for (const edge of edges) {
      let next = movePanel(tree, id, target, edge);
      // In the default portrait stack, make room for the first viewer by
      // borrowing height from the lower panels as well as the work video.
      if (vertical && !layout.slots.length && target === 'stage' && edge === 'bottom' &&
          isSplit(tree) && tree.axis === 'y' && tree.first === 'stage' && isSplit(next)) {
        const ratio = Math.min(.68, tree.ratio + 260 / height);
        if (ratio > tree.ratio) next = { ...next, ratio };
      }
      if (arrange(next, width, height, dock)) return next;
    }
  }
  return null;
}
