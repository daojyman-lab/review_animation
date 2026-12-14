'use client';

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import type { Stroke, StrokeTool } from '@/lib/types';

type Props = {
  src: string;
  videoRef: (video: HTMLVideoElement | null) => void;
  /** Canvas over the video where cached frames are shown instantly while scrubbing. */
  scrubRef?: (canvas: HTMLCanvasElement | null) => void;
  onLoaded: () => void;
  width: number;
  height: number;
  label?: ReactNode;
  readout?: ReactNode;
  /** Work date shown in the top-right corner (the version's upload date). */
  date?: string | null;
  outOfRange?: string | null;
  drawing?: boolean;
  shownStrokes?: { strokes: Stroke[]; highlight?: boolean }[];
  /** Sketch pictures laid over the frame (imported drawings); x/y/w/h are 0–1 of the frame. */
  shownImages?: { key: string; src: string; x: number; y: number; w: number; h: number; highlight?: boolean }[];
  pending?: Stroke[];
  onStroke?: (stroke: Stroke) => void;
  /** The stroke being drawn right now (null when the pen lifts), for live sharing. */
  onDraft?: (stroke: Stroke | null) => void;
  color?: string;
  brush?: number;
  /** Sketch opacity, 0–1. */
  opacity?: number;
  tool?: StrokeTool;
  /** Extra class on the outer box, used by split layouts. */
  className?: string;
  style?: CSSProperties;
  children?: ReactNode;
  paintOverlay?: (ctx: CanvasRenderingContext2D, w: number, h: number) => void;
  onPick?: (x: number, y: number) => void;
};

const REFERENCE_WIDTH = 1000;

export function paintStroke(ctx: CanvasRenderingContext2D, stroke: Stroke, w: number, h: number, alpha = 1) {
  if (stroke.points.length === 0) return;
  ctx.save();
  ctx.globalAlpha = alpha * (stroke.opacity ?? 1);
  ctx.strokeStyle = stroke.color;
  ctx.fillStyle = stroke.color;
  ctx.lineWidth = Math.max(1, (stroke.width * w) / REFERENCE_WIDTH);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const tool = stroke.tool ?? 'pen';
  const [x0, y0] = [stroke.points[0][0] * w, stroke.points[0][1] * h];
  if (stroke.points.length === 1) {
    ctx.beginPath();
    ctx.arc(x0, y0, ctx.lineWidth / 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    return;
  }
  ctx.beginPath();
  if (tool === 'pen') {
    stroke.points.forEach(([x, y], index) => (index ? ctx.lineTo(x * w, y * h) : ctx.moveTo(x * w, y * h)));
  } else {
    const last = stroke.points[stroke.points.length - 1];
    const [x1, y1] = [last[0] * w, last[1] * h];
    if (tool === 'rect') ctx.rect(Math.min(x0, x1), Math.min(y0, y1), Math.abs(x1 - x0), Math.abs(y1 - y0));
    else if (tool === 'ellipse') ctx.ellipse((x0 + x1) / 2, (y0 + y1) / 2, Math.abs(x1 - x0) / 2, Math.abs(y1 - y0) / 2, 0, 0, Math.PI * 2);
    else {
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      if (tool === 'arrow') {
        const angle = Math.atan2(y1 - y0, x1 - x0);
        const head = Math.max(10, ctx.lineWidth * 3.5);
        ctx.moveTo(x1, y1);
        ctx.lineTo(x1 - head * Math.cos(angle - 0.45), y1 - head * Math.sin(angle - 0.45));
        ctx.moveTo(x1, y1);
        ctx.lineTo(x1 - head * Math.cos(angle + 0.45), y1 - head * Math.sin(angle + 0.45));
      }
    }
  }
  ctx.stroke();
  ctx.restore();
}

export function Viewport({ src, videoRef, scrubRef, onLoaded, width, height, label, readout, date, outOfRange, drawing, shownStrokes = [], shownImages = [], pending = [], onStroke, onDraft, color = '#ff4d4f', brush = 4, opacity = 1, tool = 'pen', className, style, children, paintOverlay, onPick }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [box, setBox] = useState({ w: 0, h: 0 });
  const live = useRef<Stroke | null>(null);
  const ratio = width / Math.max(1, height);

  useLayoutEffect(() => {
    const element = container.current;
    if (!element) return;
    const update = () => {
      const cw = element.clientWidth - 24;
      const ch = element.clientHeight - 24;
      const w = Math.max(0, Math.min(cw, ch * ratio));
      setBox({ w: Math.floor(w), h: Math.floor(w / ratio) });
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, [ratio]);

  const redraw = () => {
    const element = canvas.current;
    if (!element || !box.w) return;
    const dpr = window.devicePixelRatio || 1;
    if (element.width !== Math.round(box.w * dpr)) { element.width = Math.round(box.w * dpr); element.height = Math.round(box.h * dpr); }
    const ctx = element.getContext('2d')!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, box.w, box.h);
    paintOverlay?.(ctx, box.w, box.h);
    for (const group of shownStrokes) for (const stroke of group.strokes) paintStroke(ctx, stroke, box.w, box.h, group.highlight ? 1 : 0.55);
    for (const stroke of pending) paintStroke(ctx, stroke, box.w, box.h);
    if (live.current) paintStroke(ctx, live.current, box.w, box.h);
  };

  useEffect(redraw);

  function point(event: React.PointerEvent): [number, number] {
    const rect = canvas.current!.getBoundingClientRect();
    return [(event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height];
  }

  return <div className={`viewport${className ? ` ${className}` : ''}`} ref={container} style={style}>
    {label && <div className="viewport-label">{label}</div>}
    {(date || readout) && <div className="viewport-corner">
      {date && <div className="frame-readout work-date" title="이 버전을 올린 날짜">{date}</div>}
      {readout && <div className="frame-readout">{readout}</div>}
    </div>}
    <div className="frame-box" style={{ width: box.w, height: box.h }}>
      <video key={src} ref={videoRef} src={src} preload="auto" playsInline muted onLoadedMetadata={onLoaded} disablePictureInPicture />
      {scrubRef && <canvas key={`scrub-${src}`} ref={scrubRef} className="scrub-frame" style={{ visibility: 'hidden' }} />}
      {shownImages.map((image) => <img key={image.key} src={image.src} alt="" className="sketch-image" draggable={false}
        style={{ left: `${image.x * 100}%`, top: `${image.y * 100}%`, width: `${image.w * 100}%`, height: `${image.h * 100}%`, opacity: image.highlight ? 1 : 0.6 }} />)}
      <canvas ref={canvas} className={drawing || onPick ? 'drawing' : ''} style={{ pointerEvents: drawing || onPick ? 'auto' : 'none' }}
        onPointerDown={(event) => {
          if (onPick) { const [x, y] = point(event); onPick(x, y); return; }
          if (!drawing) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          const start = point(event);
          live.current = { color, width: brush, points: tool === 'pen' ? [start] : [start, start], ...(tool !== 'pen' ? { tool } : {}), ...(opacity < 1 ? { opacity } : {}) };
          onDraft?.(live.current);
          redraw();
        }}
        onPointerMove={(event) => {
          if (!live.current) return;
          if ((live.current.tool ?? 'pen') === 'pen') live.current.points.push(point(event));
          else live.current.points[1] = point(event);
          onDraft?.({ ...live.current, points: [...live.current.points] });
          redraw();
        }}
        onPointerUp={() => {
          const done = live.current;
          // A shape that was only clicked (no drag) is dropped instead of saving a dot.
          if (done && (done.tool ?? 'pen') !== 'pen' && Math.hypot(done.points[1][0] - done.points[0][0], done.points[1][1] - done.points[0][1]) < 0.004) { live.current = null; onDraft?.(null); redraw(); return; }
          if (done) onStroke?.(done);
          live.current = null;
          onDraft?.(null);
        }} />
      {outOfRange && <div className="out-of-range">{outOfRange}</div>}
    </div>
    {children}
  </div>;
}
