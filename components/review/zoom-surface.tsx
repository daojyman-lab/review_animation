'use client';

import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { FIT, ZOOM_LEVELS, zoomBox, type ZoomBox } from './zoom';

type Props = {
  ratio?: number;
  inset?: number;
  interactive?: boolean;
  children: ReactNode | ((box: ZoomBox) => ReactNode);
};

/** The picture and all its annotations move together. Controls stay outside the transform. */
export function ZoomSurface({ ratio, inset = 0, interactive, children }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [level, setLevel] = useState(FIT);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [moveTool, setMoveTool] = useState(false);
  const drag = useRef<{ id: number; x: number; y: number } | null>(null);
  const moved = useRef(false);
  const box = zoomBox(size.w, size.h, ratio, level, pan);
  const { w, h, scale, left, top } = box;
  const movable = scale > 1 && (!interactive || moveTool);

  useLayoutEffect(() => {
    const el = host.current!;
    const resize = () => setSize({ w: Math.max(0, el.clientWidth - inset * 2), h: Math.max(0, el.clientHeight - inset * 2) });
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    return () => observer.disconnect();
  }, [inset]);
  useLayoutEffect(() => { setMoveTool(false); }, [interactive]);

  function zoom(next: number) {
    setLevel(next);
    if (next <= FIT) { setPan({ x: 0, y: 0 }); setMoveTool(false); }
    else if (w && h) setPan({ x: left / (w * scale), y: top / (h * scale) });
  }

  return <div ref={host} className="zoom-surface">
    <div className={`zoom-plane${movable ? ' movable' : ''}`}
      style={{ width: w, height: h, transform: `translate(${left}px, ${top}px) scale(${scale})` }}
      onPointerDownCapture={(e) => {
        moved.current = false;
        if (scale <= 1 || !e.isPrimary || !(e.button === 1 || (movable && e.button === 0))) return;
        e.preventDefault();
        e.stopPropagation();
        (e.target as Element).setPointerCapture(e.pointerId);
        drag.current = { id: e.pointerId, x: e.clientX - left, y: e.clientY - top };
      }}
      onPointerMoveCapture={(e) => {
        const start = drag.current;
        if (!start || start.id !== e.pointerId || !w || !h) return;
        e.stopPropagation();
        const x = e.clientX - start.x, y = e.clientY - start.y;
        if (!moved.current && Math.hypot(x - left, y - top) < 3) return;
        moved.current = true;
        setPan({ x: x / (w * scale), y: y / (h * scale) });
      }}
      onLostPointerCapture={() => { drag.current = null; }}
      onPointerUpCapture={(e) => {
        if (drag.current?.id === e.pointerId) { drag.current = null; e.stopPropagation(); }
      }}
      onClickCapture={(e) => { if (moved.current) { e.stopPropagation(); moved.current = false; } }}>
      {typeof children === 'function' ? children(box) : children}
    </div>
    <div className="zoom-controls" role="group" aria-label="화면 배율">
      {interactive && scale > 1 && <button type="button" aria-label="화면 이동" aria-pressed={moveTool}
        title="화면 이동 모드 켜기/끄기" onClick={() => setMoveTool(!moveTool)}>
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden>
          <path d="M12 2v20M2 12h20M8 6l4-4 4 4M8 18l4 4 4-4M6 8l-4 4 4 4M18 8l4 4-4 4" />
        </svg>
      </button>}
      <button type="button" aria-label="축소" title="축소" disabled={level === 0} onClick={() => zoom(level - 1)}>−</button>
      <button type="button" className="zoom-reset" title="화면에 맞추기" aria-label={`배율 ${ZOOM_LEVELS[level]}%, 화면에 맞추기`}
        onClick={() => zoom(FIT)}>{ZOOM_LEVELS[level]}%</button>
      <button type="button" aria-label="확대" title="확대" disabled={level === ZOOM_LEVELS.length - 1} onClick={() => zoom(level + 1)}>+</button>
    </div>
  </div>;
}
