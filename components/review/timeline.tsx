'use client';

import { memo, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { SEGMENT_COLORS, type Segment } from '@/lib/types';
import { frameLabel } from './feedback-range';
import { dragSegment, rangeLabel } from './logic';

export type Marker = { id: string; frame: number; endFrame?: number | null; done: boolean; sketch: boolean; standalone?: boolean; pose?: boolean };

type Props = {
  disabled?: boolean;
  frameCount: number;
  frame: number;
  onSeek: (frame: number) => void;
  segments: Segment[];
  selectedMotion: string | null;
  onSelectMotion: (motionId: string | null) => void;
  editing: boolean;
  onEditStart?: () => void;
  onSegmentsChange?: (segments: Segment[]) => void;
  markers: Marker[];
  onMarker?: (id: string) => void;
  feedbackRange?: { start: number; end: number } | null;
  onFeedbackRange?: (start: number, end: number) => void;
  range: { start: number; end: number } | null;
  badges?: Record<string, number>;
  /** Hide the motion row when nothing on screen has motions. */
  segmentRow?: boolean;
};

const LABEL_STEPS = [1, 2, 5, 10, 15, 30, 60, 90, 150, 300, 600];

// The scale changes with the duration or pane width, never with the playhead.
const Ruler = memo(function Ruler({ count, labelStep, everyFrame }: { count: number; labelStep: number; everyFrame: boolean }) {
  const minorStep = everyFrame ? 1 : Math.max(1, labelStep / 5);
  const ticks: number[] = [];
  for (let value = 0; value <= count; value += minorStep) ticks.push(value);
  return <>
    {ticks.map(value => <span key={value} className={`tick${value % labelStep === 0 ? ' major' : ''}`} style={{ left: `${value / count * 100}%` }} />)}
    {ticks.filter(value => value % labelStep === 0 && value < count).map(value =>
      <span key={`l${value}`} className="tick-label" style={{ left: `${value / count * 100}%` }}>{value}</span>)}
  </>;
});

const Cells = memo(function Cells({ count }: { count: number }) {
  return Array.from({ length: count }, (_, index) =>
    <span key={index} className="cell" style={{ left: `${index / count * 100}%`, width: `${100 / count}%` }} />);
});

// Capture on a stable row. A resize handle can disappear if it reaches the next segment.
function trackPointer(target: HTMLDivElement, id: number, update: (event: PointerEvent) => void) {
  target.setPointerCapture(id);
  const move = (event: PointerEvent) => { if (event.pointerId === id) update(event); };
  const stop = (event: PointerEvent) => {
    if (event.pointerId !== id) return;
    target.removeEventListener('pointermove', move);
    target.removeEventListener('pointerup', stop);
    target.removeEventListener('pointercancel', stop);
    target.removeEventListener('lostpointercapture', stop);
  };
  target.addEventListener('pointermove', move);
  target.addEventListener('pointerup', stop);
  target.addEventListener('pointercancel', stop);
  target.addEventListener('lostpointercapture', stop);
}

export function Timeline({ disabled, frameCount, frame, onSeek, segments, selectedMotion, onSelectMotion, editing, onEditStart, onSegmentsChange, markers, onMarker, feedbackRange, onFeedbackRange, range, badges = {}, segmentRow: showSegments = true }: Props) {
  const lane = useRef<HTMLDivElement>(null);
  const segmentRow = useRef<HTMLDivElement>(null);
  const count = Math.max(1, frameCount);
  const pct = (value: number) => `${(value / count) * 100}%`;
  const [labelCount, setLabelCount] = useState(14);
  // Long clips keep single-frame marks as long as each frame has room on screen.
  const [frameRoom, setFrameRoom] = useState({ ticks: count <= 160, cells: count <= 240 });
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      const { width } = entry.contentRect;
      setLabelCount(Math.min(14, Math.max(2, Math.floor(width / 42))));
      const next = { ticks: count <= 160 || width / count >= 4, cells: count <= 240 || width / count >= 1.5 };
      setFrameRoom((prev) => prev.ticks === next.ticks && prev.cells === next.cells ? prev : next);
    });
    if (lane.current) observer.observe(lane.current);
    return () => observer.disconnect();
  }, [count]);
  const labelStep = LABEL_STEPS.find((step) => count / step <= labelCount) ?? 600;

  function scrub(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0 || !event.isPrimary) return;
    const rect = lane.current!.getBoundingClientRect();
    if (!rect.width) return;
    let last = -1;
    const selecting = event.shiftKey && onFeedbackRange;
    let anchor = -1;
    const seekAt = ({ clientX }: { clientX: number }) => {
      const next = Math.max(0, Math.min(count - 1, Math.floor((clientX - rect.left) * count / rect.width)));
      if (next === last) return;
      if (anchor === -1) anchor = next;
      last = next;
      if (selecting) selecting(Math.min(anchor, next), Math.max(anchor, next));
      onSeek(next);
    };
    seekAt(event);
    trackPointer(event.currentTarget, event.pointerId, seekAt);
  }

  function beginDrag(event: ReactPointerEvent<HTMLDivElement>, index: number, part: 'start' | 'end' | 'move') {
    if (event.button !== 0 || !event.isPrimary || !segmentRow.current) return;
    event.stopPropagation();
    event.preventDefault();
    const { width } = segmentRow.current.getBoundingClientRect();
    if (!width) return;
    const origin = event.clientX;
    let last = 0;
    if (part === 'move') onSelectMotion(segments[index].motionId);
    else onEditStart?.();
    trackPointer(segmentRow.current, event.pointerId, ({ clientX }) => {
      const delta = Math.round((clientX - origin) * count / width);
      if (delta === last) return;
      last = delta;
      onSegmentsChange?.(dragSegment(segments, index, part, delta, count));
    });
  }

  return <div className="timeline" inert={disabled}>
    <div className="tl-row">
      <div className="tl-label" />
      <div className="tl-lane">
        <div className="tl-ruler" onPointerDown={scrub}>
          <Ruler count={count} labelStep={labelStep} everyFrame={frameRoom.ticks} />
          {range && <span className="range" style={{ left: pct(range.start), width: pct(range.end - range.start + 1) }} />}
        </div>
        <div className="playhead" style={{ left: `calc(${pct(frame)} + ${50 / count}%)` }} />
      </div>
    </div>
    <div className="tl-row">
      <div className="tl-label">프레임</div>
      {/* Measure this row: short windows hide the ruler and motion rows. */}
      <div className="tl-lane" ref={lane}>
        <div className="tl-frames" onPointerDown={scrub} title={onFeedbackRange ? 'Shift+드래그로 피드백 범위 선택' : undefined}>
          {frameRoom.cells && <Cells count={count} />}
          {markers.map((marker) => marker.endFrame != null && <span key={'range-' + marker.id} className={`feedback-band${marker.done ? ' done' : ''}`}
            style={{ left: pct(marker.frame), width: pct(marker.endFrame - marker.frame + 1) }} />)}
          {feedbackRange && <span className="feedback-band draft" style={{ left: pct(feedbackRange.start), width: pct(feedbackRange.end - feedbackRange.start + 1) }} />}
          {markers.map((marker) => <span key={marker.id} title={frameLabel(marker) + (marker.pose ? ' · 포즈' : marker.standalone ? ' · 스케치' : '')}
            className={`marker${marker.done ? ' done' : ''}${marker.sketch ? ' sketch' : ''}${marker.standalone ? ' standalone' : ''}${marker.pose ? ' pose' : ''}`}
            style={{ left: `calc(${pct(marker.frame)} + ${50 / count}%)` }}
            onPointerDown={(event) => {
              if (event.shiftKey || marker.standalone) return;
              event.stopPropagation();
              if (onMarker) onMarker(marker.id); else onSeek(marker.frame);
            }} />)}
        </div>
        <div className="playhead" style={{ left: `calc(${pct(frame)} + ${50 / count}%)` }} />
      </div>
    </div>
    {showSegments && <div className="tl-row">
      <div className="tl-label">동작 구간</div>
      <div className="tl-lane">
        <div ref={segmentRow} className={`tl-segments${editing ? ' editing' : ''}`}>
          {segments.map((segment, index) => {
            const color = SEGMENT_COLORS[segment.color % SEGMENT_COLORS.length];
            const selected = selectedMotion === segment.motionId;
            return <div key={segment.motionId} className={`seg${selected ? ' selected' : ''}`}
              style={{ left: pct(segment.start), width: `calc(${pct(segment.end - segment.start + 1)} - 2px)`, background: color }}
              onPointerDown={editing ? (event) => beginDrag(event, index, 'move') : undefined}
              onClick={editing ? undefined : () => onSelectMotion(selected ? null : segment.motionId)}
              title={`${segment.name} · ${rangeLabel(segment)}${editing ? ' · 끌어서 구간 이동' : ''}`}>
              <span>{segment.name}</span>
              <span className="seg-range">{rangeLabel(segment)}</span>
              {!!badges[segment.motionId] && <span className="seg-badge">{badges[segment.motionId]}</span>}
            </div>;
          })}
          {editing && segments.map((segment, index) => {
            const prevAdjacent = index > 0 && segments[index - 1].end + 1 === segment.start;
            const nextAdjacent = index < segments.length - 1 && segment.end + 1 === segments[index + 1].start;
            return <span key={`h${segment.motionId}`}>
              {<div className="seg-handle" style={{ left: pct(segment.start) }} onPointerDown={(event) => beginDrag(event, index, 'start')} title={prevAdjacent ? '구간 경계' : '시작'} />}
              {!nextAdjacent && <div className="seg-handle" style={{ left: pct(segment.end + 1) }} onPointerDown={(event) => beginDrag(event, index, 'end')} title="끝" />}
            </span>;
          })}
        </div>
        <div className="playhead" style={{ left: `calc(${pct(frame)} + ${50 / count}%)` }} />
      </div>
    </div>}
  </div>;
}
