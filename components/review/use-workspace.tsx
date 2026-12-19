'use client';

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { useToast } from '../ui';
import { readLocal, writeLocal } from './reference-preferences';
import { addSlot, arrange, defaults, initialTree, isSlot, movePanel, readWorkspace, removeSlot, resize, tabOrder, tabs,
  type Area, type Box, type Divider, type DockState, type Drop, type Panel, type Slot, type Tab, type Workspace } from './workspace-layout';

type Bar = 'sketch' | 'view' | 'both';
type Preview = { box: Box; label: string; invalid?: boolean };
const labels = { left: '왼쪽 분할', right: '오른쪽 분할', top: '위로 분할', bottom: '아래로 분할',
  merge: '탭으로 합치기', before: '앞에 넣기', after: '뒤에 넣기' };

function destination(x: number, y: number, source: Panel) {
  const el = document.elementFromPoint(x, y);
  const panel = el?.closest<HTMLElement>('[data-panel]');
  if (!panel) return null;
  const tab = Array.isArray(source) ? el?.closest<HTMLElement>('[data-panel-tab]') : null;
  const target = (tab?.dataset.panelTab || panel.dataset.panel) as Area;
  const rect = (tab ?? panel).getBoundingClientRect();
  const dx = (x - rect.left) / rect.width, dy = (y - rect.top) / rect.height;
  let zone: Drop;
  if (tab) zone = dx < .5 ? 'before' : 'after';
  else if (target !== 'stage' && target !== 'dock' && !isSlot(target) && Array.isArray(source) &&
    Math.max(Math.abs(dx - .5), Math.abs(dy - .5)) < .23) zone = 'merge';
  else if (Math.abs(dx - .5) > Math.abs(dy - .5)) zone = dx < .5 ? 'left' : 'right';
  else zone = dy < .5 ? 'top' : 'bottom';
  return { target, zone, rect };
}

export function useWorkspace(profile: string, dock: DockState, hidden: boolean, activate: (tab: Tab) => void) {
  const key = 'fr_workspace_v1:' + profile;
  const toast = useToast();
  const [editing, edit] = useState(false);
  const [settings, setSettings] = useState<Workspace>(defaults);
  const [preview, showPreview] = useState<Preview | null>(null);
  const [element, bodyRef] = useState<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const cancel = useRef<(() => void) | null>(null);
  const dragged = useRef(false);

  useLayoutEffect(() => {
    setSettings(readWorkspace(readLocal(key)));
    return () => cancel.current?.();
  }, [key]);
  useLayoutEffect(() => {
    if (!element) return;
    const observer = new ResizeObserver(() => setSize({ width: element.clientWidth, height: element.clientHeight }));
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  useEffect(() => {
    if (!editing) return;
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopImmediatePropagation();
      if (cancel.current) cancel.current();
      else edit(false);
    };
    window.addEventListener('keydown', escape, true);
    return () => window.removeEventListener('keydown', escape, true);
  }, [editing]);

  const tree = useMemo(() => settings.tree ?? initialTree(profile !== 'right', size.width, size.height),
    [settings.tree, profile, size]);
  const geometry = useMemo(() => hidden || (!editing && !settings.tree) ? null :
    arrange(tree, size.width, size.height, dock), [hidden, editing, settings.tree, tree, size, dock]);
  const order = settings.tree ? tabOrder(tree) : [...tabs];

  function commit(next: Workspace) {
    setSettings(next);
    writeLocal(key, JSON.stringify(next));
  }
  function toggle(value: boolean) {
    cancel.current?.();
    edit(value);
  }
  function createSlot() {
    const next = addSlot(tree, `slot-${Date.now()}`, size.width, size.height, dock, profile !== 'right');
    if (next) commit({ ...settings, tree: next });
    else toast('빈 패널을 넣을 공간이 부족합니다. 창을 키우거나 기존 패널을 합쳐 주세요.');
  }
  function closeSlot(id: Slot) {
    commit({ ...settings, tree: removeSlot(tree, id) });
  }

  // Capture pointer movement across video, canvas and panel boundaries. Defer
  // changes until release, so a cancelled drag never detaches a tab or a video.
  function begin(e: ReactPointerEvent<HTMLElement>, source: Panel | Bar | Divider) {
    if (!editing || !element || !e.isPrimary || e.button !== 0) return;
    cancel.current?.();
    const handle = e.currentTarget, id = e.pointerId;
    const { clientX: startX, clientY: startY } = e;
    const rect = element.getBoundingClientRect();
    handle.setPointerCapture(id);
    dragged.current = false;
    let next: Workspace | null = null;
    const move = (event: PointerEvent) => {
      if (event.pointerId !== id) return;
      const { clientX: x, clientY: y } = event;
      if (!dragged.current && Math.hypot(x - startX, y - startY) < 5) return;
      dragged.current = true;
      next = null;
      if (typeof source === 'object' && !Array.isArray(source)) {
        const { split, start, length, min, max } = source;
        const point = split.axis === 'x' ? x - rect.left : y - rect.top;
        const cut = Math.max(min, Math.min(max, point - start));
        next = { ...settings, tree: resize(tree, split, cut / length) };
        setSettings(next);
        return;
      }
      if (source === 'both' || source === 'view' || source === 'sketch') {
        const bottom = y > rect.top + rect.height / 2;
        next = { ...settings, sketchBottom: source === 'view' ? settings.sketchBottom : bottom,
          viewBottom: source === 'sketch' ? settings.viewBottom : bottom };
        showPreview({ box: { left: 6, top: bottom ? size.height - 54 : 6, width: size.width - 12, height: 48 },
          label: bottom ? '아래 도구 모음으로 이동' : '위 도구 모음으로 이동' });
        return;
      }
      const hit = destination(x, y, source);
      if (!hit) { showPreview(null); return; }
      const { target, zone } = hit;
      const moved = movePanel(tree, source, target, zone);
      if (moved === tree) { showPreview(null); return; }
      const result = arrange(moved, size.width, size.height, dock);
      const first = Array.isArray(source) ? source[0] : source;
      const box = result?.boxes[first] ?? { left: 5, top: 5, width: size.width - 10, height: 48 };
      if (result) next = { ...settings, tree: moved };
      if (zone === 'before' || zone === 'after') {
        showPreview({ box: { left: (zone === 'before' ? hit.rect.left : hit.rect.right) - rect.left - 2,
          top: hit.rect.top - rect.top, width: 4, height: hit.rect.height }, label: '' });
      } else showPreview({ box, label: result ? labels[zone] : '분할할 공간이 부족합니다', invalid: !result });
    };
    function finish(event?: PointerEvent) {
      if (event && event.pointerId !== id) return;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', abort);
      window.removeEventListener('blur', abort);
      handle.removeEventListener('lostpointercapture', abort);
      cancel.current = null;
      if (handle.hasPointerCapture(id)) handle.releasePointerCapture(id);
      showPreview(null);
      if (event && next) {
        commit(next);
        if (Array.isArray(source) && source.length === 1) activate(source[0]);
      } else if (dragged.current) setSettings(settings);
      // Suppress the synthetic click following a drag but allow a normal tab click.
      setTimeout(() => { dragged.current = false; }, 0);
    }
    function abort() { finish(); }
    cancel.current = abort;
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', abort);
    window.addEventListener('blur', abort);
    handle.addEventListener('lostpointercapture', abort);
  }

  function grip(source: Panel | Bar, label: string) {
    return editing && <button type="button" className="workspace-grip" title={label} aria-label={label}
      onPointerDown={e => begin(e, source)}
      onClick={() => {
        if (dragged.current) return;
        if (source === 'sketch') commit({ ...settings, sketchBottom: !settings.sketchBottom });
        else if (source === 'view') commit({ ...settings, viewBottom: !settings.viewBottom });
        else if (source === 'both') commit({ ...settings, sketchBottom: !settings.viewBottom, viewBottom: !settings.viewBottom });
        else toast('손잡이를 끌어 원하는 위치에 놓으세요.');
      }}>
      <svg width="12" height="18" viewBox="0 0 12 18" fill="currentColor" aria-hidden>
        {[3, 9, 15].map(y => <g key={y}><circle cx="3" cy={y} r="1.55" /><circle cx="9" cy={y} r="1.55" /></g>)}
      </svg>
    </button>;
  }
  const guides = editing && <>
    {geometry?.dividers.map((divider, i) => {
      const { split, box, start, min, max, length } = divider;
      const x = split.axis === 'x';
      const current = (x ? box.left : box.top) - start;
      return <div key={i} role="separator" tabIndex={0} aria-label="패널 크기 조절"
        aria-orientation={x ? 'vertical' : 'horizontal'} aria-valuenow={current} aria-valuemin={min} aria-valuemax={max}
        className={'workspace-divider ' + split.axis} style={box} onPointerDown={e => begin(e, divider)}
        onKeyDown={e => {
          const delta = e.key === (x ? 'ArrowLeft' : 'ArrowUp') ? -12 : e.key === (x ? 'ArrowRight' : 'ArrowDown') ? 12 : 0;
          if (!delta) return;
          e.preventDefault();
          e.stopPropagation();
          commit({ ...settings, tree: resize(tree, split, Math.max(min, Math.min(max, current + delta)) / length) });
        }} />;
    })}
    {preview && <div className={'workspace-preview' + (preview.invalid ? ' invalid' : '')} style={preview.box}>
      {preview.label && <strong>{preview.label}</strong>}
    </div>}
  </>;
  return { editing, toggle, bodyRef, geometry, order, settings, grip, begin, guides, dragged, createSlot, closeSlot,
    reset: () => { commit(defaults); toast('기본 배치로 복원했습니다.'); } };
}
