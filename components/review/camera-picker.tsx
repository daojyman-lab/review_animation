'use client';

import { useId, useRef, type KeyboardEvent } from 'react';
import type { View } from '@/lib/types';
import { withShare } from '../api';
import * as I from '../icons';

type Props = {
  views: View[];
  view: View;
  token: string | null;
  main?: boolean;
  onSelect: (id: string) => void;
  onCompare?: () => void;
};

export function CameraPicker({ views, view, token, main, onSelect, onCompare }: Props) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  if (views.length < 2) return <span className="tag">{view.name}</span>;

  function choose(next: View) {
    menu.current?.hidePopover();
    if (next.id !== view.id) onSelect(next.id);
  }

  function handleKeys(event: KeyboardEvent<HTMLDivElement>) {
    // Keep menu navigation separate from the review player's frame and segment shortcuts.
    event.stopPropagation();
    const key = event.key;
    if (key === 'Tab') { menu.current?.hidePopover(); return; }
    if (main && /^[1-9]$/.test(key) && !event.ctrlKey && !event.altKey && !event.metaKey) {
      const next = views[Number(key) - 1];
      if (next) choose(next);
      return;
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(key)) return;
    event.preventDefault();
    const rows = Array.from(event.currentTarget.querySelectorAll('button'));
    const index = rows.indexOf(document.activeElement as HTMLButtonElement);
    const next = key === 'Home' ? 0 : key === 'End' ? rows.length - 1 : index + (key === 'ArrowDown' ? 1 : -1);
    rows[(next + rows.length) % rows.length].focus();
  }

  return <>
    <button type="button" className="tag camera-trigger" ref={trigger} popoverTarget={id} aria-haspopup="menu"
      aria-label={`카메라 시점 선택, 현재 ${view.name}`} title={view.name}
      onKeyDown={(event) => { if (event.key === ' ') event.stopPropagation(); }}>
      <span>{view.name}</span><I.ChevronDown size={12} />
    </button>
    <div id={id} ref={menu} popover="auto" className="menu camera-menu" role="menu" aria-label="카메라 시점"
      onBeforeToggle={(event) => {
        if (event.newState !== 'open' || !trigger.current) return;
        // A top-layer popover stays visible even in small, overflow-hidden split panes.
        const rect = trigger.current.getBoundingClientRect();
        const style = event.currentTarget.style;
        style.left = `clamp(8px, ${rect.left}px, 100vw - var(--camera-width) - 8px)`;
        style.top = `${rect.bottom + 5}px`;
        style.maxHeight = `min(360px, 100dvh - ${rect.bottom + 13}px)`;
      }}
      onToggle={(event) => {
        if (event.newState === 'open') event.currentTarget.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus();
      }}
      // Return Space to playback after a pointer selection, but preserve keyboard focus for keyboard users.
      onClick={(event) => { if (event.detail > 0) trigger.current?.blur(); }}
      onKeyDown={handleKeys}>
      {views.map((item, index) => <button type="button" key={item.id} role="menuitemradio" aria-checked={view.id === item.id}
        tabIndex={-1} title={item.name} onClick={() => choose(item)}>
        {item.hasThumb ? <img loading="lazy" src={withShare(`/api/media/${item.id}/thumb`, token)} alt="" />
          : <span className="camera-placeholder"><I.Camera size={15} /></span>}
        <span className="camera-name">{item.name}</span>
        {item.offset > 0 && <span className="muted">+{item.offset}f</span>}
        {item.id === view.id ? <I.Check size={15} /> : main && index < 9 && <kbd className="kbd">{index + 1}</kbd>}
      </button>)}
      {onCompare && <><hr /><button type="button" role="menuitem" tabIndex={-1}
        onClick={() => { menu.current?.hidePopover(); onCompare(); }}><I.Columns size={15} />시점 나란히</button></>}
    </div>
  </>;
}
