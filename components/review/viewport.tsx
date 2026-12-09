'use client';

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { Stroke } from '@/lib/types';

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
  children?: ReactNode;
  paintOverlay?: (ctx: CanvasRenderingContext2D, w: number, h: number) => void;
  onPick?: (x: number, y: number) => void;
};

const REFERENCE_WIDTH = 1000;

function paint(ctx: CanvasRenderingContext2D, stroke: Stroke, w: number, h: number, alpha = 1) {
  if (stroke.points.length === 0) return;
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = stroke.color;
  ctx.fillStyle = stroke.color;
  ctx.lineWidth = Math.max(1, (stroke.width * w) / REFERENCE_WIDTH);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (stroke.points.length === 1) {
    const [x, y] = stroke.points[0];
    ctx.beginPath();
    ctx.arc(x * w, y * h, ctx.lineWidth / 2, 0, Math.PI * 2);
    ctx.fill();
    return;
  }
  ctx.beginPath();
  stroke.points.forEach(([x, y], index) => (index ? ctx.lineTo(x * w, y * h) : ctx.moveTo(x * w, y * h)));
  ctx.stroke();
}

export function Viewport({ src, videoRef, scrubRef, onLoaded, width, height, label, readout, outOfRange, drawing, shownStrokes = [], shownImages = [], pending = [], onStroke, onDraft, color = '#ff4d4f', brush = 4, children, paintOverlay, onPick }: Props) {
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
    for (const group of shownStrokes) for (const stroke of group.strokes) paint(ctx, stroke, box.w, box.h, group.highlight ? 1 : 0.55);
    for (const stroke of pending) paint(ctx, stroke, box.w, box.h);
    if (live.current) paint(ctx, live.current, box.w, box.h);
  };

  useEffect(redraw);

  function point(event: React.PointerEvent): [number, number] {
    const rect = canvas.current!.getBoundingClientRect();
    return [(event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height];
  }

  return <div className="viewport" ref={container}>
    {label && <div className="viewport-label">{label}</div>}
    {readout && <div className="frame-readout">{readout}</div>}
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
          live.current = { color, width: brush, points: [point(event)] };
          onDraft?.(live.current);
          redraw();
        }}
        onPointerMove={(event) => {
          if (!live.current) return;
          live.current.points.push(point(event));
          onDraft?.({ ...live.current, points: [...live.current.points] });
          redraw();
        }}
        onPointerUp={() => {
          if (live.current) onStroke?.(live.current);
          live.current = null;
          onDraft?.(null);
        }} />
      {outOfRange && <div className="out-of-range">{outOfRange}</div>}
    </div>
    {children}
  </div>;
}
