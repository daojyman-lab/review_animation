'use client';

import { useRef, useState, type PointerEvent } from 'react';
import { alignedFrame, dragRange, limitFrame, type CompareTrack, type FrameRange, type RangePart } from './compare-ranges';

type Change = (track: CompareTrack, next: FrameRange, previewEnd?: boolean) => void;

function FrameField({ track, part, change }: { track: CompareTrack; part: 'start' | 'end'; change: Change }) {
  const [draft, setDraft] = useState<string | null>(null);
  const { range, bounds, slot } = track;
  const label = slot + (part === 'start' ? ' 시작 프레임' : ' 끝 프레임');
  return <input type="number" aria-label={label} title={label}
    min={part === 'start' ? bounds.start : range.start} max={part === 'end' ? bounds.end : range.end}
    value={draft ?? range[part]} onFocus={(e) => e.target.select()}
    onChange={(e) => setDraft(e.target.value)}
    onBlur={() => {
      if (draft && Number.isFinite(Number(draft))) change(track, dragRange(bounds, range, part, 0, Number(draft)));
      setDraft(null);
    }}
    onKeyDown={(e) => {
      if (e.key === 'Enter') e.currentTarget.blur();
      if (e.key === 'Escape') { e.stopPropagation(); setDraft(null); }
    }} />;
}

function Lane({ track, frame, change, seek }: { track: CompareTrack; frame: number; change: Change; seek: (offset: number) => void }) {
  const { bounds, range, slot, name } = track;
  const count = bounds.end - bounds.start + 1;
  const percent = (n: number) => ((n - bounds.start) * 100 / count) + '%';
  const drag = useRef<{ part: RangePart; anchor: number; initial: FrameRange; moved: boolean } | null>(null);
  const at = (e: PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    return limitFrame(bounds.start + Math.floor((e.clientX - box.left) * count / box.width), bounds);
  };
  const full = range.start === bounds.start && range.end === bounds.end;
  return <div className="cut-row" data-slot={slot}>
    <b>{slot}</b><span className="cut-source" title={name}>{name}</span>
    <div className="cut-lane" title="드래그로 구간 지정 · 양끝으로 길이 조절 · 가운데로 이동 · Shift+드래그로 다시 지정"
      onPointerDown={(e) => {
        if (e.button !== 0 || !e.isPrimary) return;
        e.preventDefault();
        const part = (e.target as HTMLElement).dataset.part as RangePart | undefined;
        drag.current = { part: e.shiftKey || !part || (full && part === 'move') ? 'draw' : part, anchor: at(e), initial: range, moved: false };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
        const point = at(e);
        if (!d.moved && point === d.anchor) return;
        d.moved = true;
        const next = dragRange(bounds, d.initial, d.part, d.anchor, point);
        if (range.start !== next.start || range.end !== next.end) change(track, next, d.part === 'end' || (d.part === 'draw' && point > d.anchor));
      }}
      onPointerUp={() => {
        const d = drag.current;
        if (d) seek(d.moved ? 0 : limitFrame(d.anchor, range) - range.start);
        drag.current = null;
      }}
      onLostPointerCapture={() => { drag.current = null; }}>
      <div className="cut-block" data-part="move" style={{ left: percent(range.start), width: (range.end - range.start + 1) * 100 / count + '%', cursor: full ? 'crosshair' : 'grab' }}>
        <span data-part="start" /><span data-part="end" />
      </div>
      <i style={{ left: percent(frame + 0.5) }} />
    </div>
    <div className="cut-fields">
      <FrameField track={track} part="start" change={change} />–<FrameField track={track} part="end" change={change} />f
    </div>
    <span className="cut-length">{range.end - range.start + 1}f</span>
  </div>;
}

export function CompareRangesPanel({ tracks, frame, change, reset, seek, waiting, note = 'A 기준 재생 · 짧은 구간은 끝에서 대기' }: {
  tracks: CompareTrack[]; frame: number; change: Change; reset: () => void; seek: (frame: number) => void; waiting: boolean; note?: string;
}) {
  const base = tracks[0].range.start;
  return <section className="cut-panel" aria-label="비교 구간">
    <div className="cut-head">
      <strong>비교 구간</strong>
      <span>양끝으로 길이 조절 · 가운데로 이동 · 클릭해 탐색 · Shift+드래그로 다시 지정</span>
      <span className="spacer" />
      <span>{waiting ? '영상 길이 확인 중…' : note}</span>
      <button className="btn ghost sm" onClick={reset}>초기화</button>
    </div>
    {tracks.map((track) => <Lane key={track.key} track={track} frame={alignedFrame(frame, base, track.range)}
      change={change} seek={(offset) => seek(base + offset)} />)}
  </section>;
}
