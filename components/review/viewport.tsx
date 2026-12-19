'use client';

import { useLayoutEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import { ZoomSurface } from './zoom-surface';
import { inkResolution, type ZoomBox } from './zoom';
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
  date?: ReactNode;
  outOfRange?: string | null;
  drawing?: boolean;
  shownStrokes?: Stroke[];
  /** Sketch pictures laid over the frame (imported drawings); x/y/w/h are 0–1 of the frame. */
  shownImages?: { key: string; src: string; x: number; y: number; w: number; h: number }[];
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

function paintStroke(ctx: CanvasRenderingContext2D, stroke: Stroke, w: number, h: number) {
  if (stroke.points.length === 0) return;
  ctx.save();
  ctx.globalAlpha = stroke.opacity ?? 1;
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

export function Viewport(props: Props) {
  const { src, width, height, className, style, label, date, readout, children, drawing, onPick, outOfRange } = props;
  return <div className={`viewport${className ? ` ${className}` : ''}`} style={style}>
    {label && <div className="viewport-label">{label}</div>}
    {(date || readout) && <div className="viewport-corner">
      {date}
      {readout && <div className="frame-readout">{readout}</div>}
    </div>}
    <ZoomSurface key={src} ratio={width / Math.max(1, height)} inset={12} interactive={!!(drawing || onPick)}>
      {(box) => <Frame {...props} box={box} />}
    </ZoomSurface>
    {outOfRange && <div className="out-of-range">{outOfRange}</div>}
    {children}
  </div>;
}

function Frame({ box, src, videoRef, scrubRef, onLoaded, drawing, shownStrokes = [], shownImages = [], onStroke, onDraft,
  color = '#ff4d4f', brush = 4, opacity = 1, tool = 'pen', paintOverlay, onPick }: Props & { box: ZoomBox }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const live = useRef<Stroke | null>(null);
  const hasInk = useRef(false);
  // Capture the destination at pen-down, even if the playhead moves before pen-up.
  const commit = useRef(onStroke);

  const redraw = () => {
    const element = canvas.current;
    if (!element || !box.w || !box.h) return;
    // A plain video frame needs no full-size canvas clear or redraw. Clear
    // once when the last stroke or trajectory disappears.
    const paint = !!paintOverlay || !!live.current || shownStrokes.length > 0;
    if (!paint && !hasInk.current) return;
    hasInk.current = paint;
    const resolution = inkResolution(box, window.devicePixelRatio || 1);
    const width = Math.round(box.w * resolution), height = Math.round(box.h * resolution);
    if (element.width !== width || element.height !== height) { element.width = width; element.height = height; }
    const ctx = element.getContext('2d')!;
    ctx.setTransform(width / box.w, 0, 0, height / box.h, 0, 0);
    ctx.clearRect(0, 0, box.w, box.h);
    paintOverlay?.(ctx, box.w, box.h);
    for (const stroke of shownStrokes) paintStroke(ctx, stroke, box.w, box.h);
    if (live.current) paintStroke(ctx, live.current, box.w, box.h);
  };

  useLayoutEffect(redraw);

  function point(event: React.PointerEvent): [number, number] {
    const rect = canvas.current!.getBoundingClientRect();
    return [(event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height];
  }

  return <div className="frame-box">
      <video key={src} ref={videoRef} src={src} preload="auto" playsInline muted onLoadedMetadata={onLoaded} disablePictureInPicture />
      {scrubRef && <canvas key={`scrub-${src}`} ref={scrubRef} className="scrub-frame" style={{ visibility: 'hidden' }} />}
      {shownImages.map((image) => <img key={image.key} src={image.src} alt="" className="sketch-image" draggable={false}
        style={{ left: `${image.x * 100}%`, top: `${image.y * 100}%`, width: `${image.w * 100}%`, height: `${image.h * 100}%` }} />)}
      <canvas ref={canvas} className={drawing || onPick ? 'drawing' : ''} style={{ pointerEvents: drawing || onPick ? 'auto' : 'none' }}
        onPointerDown={(event) => {
          if (!event.isPrimary || event.button !== 0) return;
          if (onPick) { const [x, y] = point(event); onPick(x, y); return; }
          if (!drawing) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          commit.current = onStroke;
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
        onPointerCancel={() => { live.current = null; onDraft?.(null); redraw(); }}
        onPointerUp={() => {
          const done = live.current;
          // A shape that was only clicked (no drag) is dropped instead of saving a dot.
          if (done && (done.tool ?? 'pen') !== 'pen' && Math.hypot(done.points[1][0] - done.points[0][0], done.points[1][1] - done.points[0][1]) < 0.004) { live.current = null; onDraft?.(null); redraw(); return; }
          if (done) commit.current?.(done);
          live.current = null;
          onDraft?.(null);
        }} />
  </div>;
}
