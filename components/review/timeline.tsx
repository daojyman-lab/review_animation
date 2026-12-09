'use client';

import { useRef, type PointerEvent as ReactPointerEvent } from 'react';
import { SEGMENT_COLORS, type Segment } from '@/lib/types';
import { rangeLabel } from './logic';

export type Marker = { id: string; frame: number; done: boolean; sketch: boolean };

type Props = {
  frameCount: number;
  frame: number;
  onSeek: (frame: number) => void;
  segments: Segment[];
  selectedMotion: string | null;
  onSelectMotion: (motionId: string | null) => void;
  editing: boolean;
  onSegmentsChange?: (segments: Segment[]) => void;
  markers: Marker[];
  onMarker?: (id: string) => void;
  range: { start: number; end: number } | null;
  badges?: Record<string, number>;
};

const LABEL_STEPS = [1, 2, 5, 10, 15, 30, 60, 90, 150, 300, 600];

export function Timeline({ frameCount, frame, onSeek, segments, selectedMotion, onSelectMotion, editing, onSegmentsChange, markers, onMarker, range, badges = {} }: Props) {
  const lane = useRef<HTMLDivElement>(null);
  const count = Math.max(1, frameCount);
  const pct = (value: number) => `${(value / count) * 100}%`;
  const labelStep = LABEL_STEPS.find((step) => count / step <= 14) ?? 600;
  const minorStep = count <= 160 ? 1 : Math.max(1, labelStep / 5);

  function frameFromEvent(event: { clientX: number }, boundary = false) {
    const rect = lane.current!.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    return boundary ? Math.round(ratio * count) : Math.min(count - 1, Math.floor(ratio * count));
  }

  function scrub(event: ReactPointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return;
    const target = event.currentTarget;
    target.setPointerCapture(event.pointerId);
    let last = frameFromEvent(event);
    onSeek(last);
    // Only seek when the frame under the pointer actually changes.
    const move = (e: PointerEvent) => { const next = frameFromEvent(e); if (next !== last) { last = next; onSeek(next); } };
    const up = () => { target.removeEventListener('pointermove', move); target.removeEventListener('pointerup', up); };
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', up);
  }

  function dragHandle(event: ReactPointerEvent<HTMLDivElement>, index: number, edge: 'start' | 'end') {
    event.stopPropagation();
    event.preventDefault();
    const target = event.currentTarget;
    target.setPointerCapture(event.pointerId);
    const initial = segments.map((segment) => ({ ...segment }));
    const move = (e: PointerEvent) => {
      const next = initial.map((segment) => ({ ...segment }));
      const seg = next[index];
      const boundary = frameFromEvent(e, true);
      if (edge === 'start') {
        const prev = next[index - 1];
        const adjacent = prev && initial[index - 1].end + 1 === initial[index].start;
        const min = prev ? (adjacent ? prev.start + 1 : prev.end + 1) : 0;
        seg.start = Math.min(seg.end, Math.max(min, boundary));
        if (adjacent) prev.end = seg.start - 1;
        onSeek(seg.start);
      } else {
        const nextSeg = next[index + 1];
        const adjacent = nextSeg && initial[index].end + 1 === initial[index + 1].start;
        const max = nextSeg ? (adjacent ? nextSeg.end - 1 : nextSeg.start - 1) : count - 1;
        seg.end = Math.max(seg.start, Math.min(max, boundary - 1));
        if (adjacent) nextSeg.start = seg.end + 1;
        onSeek(seg.end);
      }
      onSegmentsChange?.(next);
    };
    const up = () => { target.removeEventListener('pointermove', move); target.removeEventListener('pointerup', up); };
    target.addEventListener('pointermove', move);
    target.addEventListener('pointerup', up);
  }

  const ticks: number[] = [];
  for (let value = 0; value <= count; value += minorStep) ticks.push(value);

  return <div className="timeline">
    <div className="tl-row">
      <div className="tl-label" />
      <div className="tl-lane" ref={lane}>
        <div className="tl-ruler" onPointerDown={scrub}>
          {ticks.map((value) => <span key={value} className={`tick${value % labelStep === 0 ? ' major' : ''}`} style={{ left: pct(value) }} />)}
          {ticks.filter((value) => value % labelStep === 0 && value < count).map((value) => <span key={`l${value}`} className="tick-label" style={{ left: pct(value) }}>{value}</span>)}
          {range && <span className="range" style={{ left: pct(range.start), width: pct(range.end - range.start + 1) }} />}
        </div>
        <div className="playhead" style={{ left: `calc(${pct(frame)} + ${50 / count}%)` }} />
      </div>
    </div>
    <div className="tl-row">
      <div className="tl-label">프레임</div>
      <div className="tl-lane">
        <div className="tl-frames" onPointerDown={scrub}>
          {count <= 240 && Array.from({ length: count }, (_, index) => <span key={index} className="cell" style={{ left: pct(index), width: pct(1) }} />)}
          {markers.map((marker) => <span key={marker.id} title={`${marker.frame}f`} className={`marker${marker.done ? ' done' : ''}${marker.sketch ? ' sketch' : ''}`}
            style={{ left: `calc(${pct(marker.frame)} + ${50 / count}%)` }}
            onPointerDown={(event) => { event.stopPropagation(); onSeek(marker.frame); onMarker?.(marker.id); }} />)}
        </div>
        <div className="playhead" style={{ left: `calc(${pct(frame)} + ${50 / count}%)` }} />
      </div>
    </div>
    <div className="tl-row">
      <div className="tl-label">동작 구간</div>
      <div className="tl-lane">
        <div className="tl-segments">
          {segments.map((segment, index) => {
            const color = SEGMENT_COLORS[segment.color % SEGMENT_COLORS.length];
            const selected = selectedMotion === segment.motionId;
            return <div key={segment.motionId} className={`seg${selected ? ' selected' : ''}`}
              style={{ left: pct(segment.start), width: `calc(${pct(segment.end - segment.start + 1)} - 2px)`, background: `linear-gradient(180deg, ${color}, ${color}cc)` }}
              onClick={() => { onSelectMotion(selected && !editing ? null : segment.motionId); if (!selected || editing) onSeek(segment.start); }}
              title={`${segment.name} · ${rangeLabel(segment)}`}>
              <span>{segment.name}</span>
              <span className="seg-range">{rangeLabel(segment)}</span>
              {!!badges[segment.motionId] && <span className="seg-badge">{badges[segment.motionId]}</span>}
            </div>;
          })}
          {editing && segments.map((segment, index) => {
            const prevAdjacent = index > 0 && segments[index - 1].end + 1 === segment.start;
            const nextAdjacent = index < segments.length - 1 && segment.end + 1 === segments[index + 1].start;
            return <span key={`h${segment.motionId}`}>
              {<div className="seg-handle" style={{ left: pct(segment.start) }} onPointerDown={(event) => dragHandle(event, index, 'start')} title={prevAdjacent ? '구간 경계' : '시작'} />}
              {!nextAdjacent && <div className="seg-handle" style={{ left: pct(segment.end + 1) }} onPointerDown={(event) => dragHandle(event, index, 'end')} title="끝" />}
            </span>;
          })}
        </div>
        <div className="playhead" style={{ left: `calc(${pct(frame)} + ${50 / count}%)` }} />
      </div>
    </div>
  </div>;
}
