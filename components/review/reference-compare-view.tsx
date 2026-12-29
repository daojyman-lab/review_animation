'use client';

import { useEffect, useRef, useState, type RefObject } from 'react';
import { FPS, type Reference, type Version } from '@/lib/types';
import * as I from '../icons';
import { limitFrame } from './compare-ranges';
import { CompareRangesPanel } from './compare-ranges-panel';
import { layoutOf } from './draw-toolbar';
import { clipSegments, clockLength, REF_SLOTS, refTracks, setPane, type RefsPlayback, type RefsView } from './reference-compare';
import { Timeline } from './timeline';
import { ReferenceDropTargets, RefPane, referenceOption } from './references';

const SPEEDS = [0.1, 0.25, 0.5, 1, 1.5, 2];

type Props = {
  view: RefsView;
  references: Reference[];
  /** Work videos for the panes beside the main one, shaped like references. */
  clips: Reference[];
  versions: Version[];
  token: string | null;
  durations: Record<string, number>;
  onDuration: (id: string, seconds: number) => void;
  /** Called before every change made by this person, so a watch-together session follows them. */
  onTouch: () => void;
  onChange: (view: RefsView) => void;
  onClosePane: (index: number) => void;
  onExit: () => void;
  dragged?: Reference | null;
  onPlace: (index: number, id: string) => void;
  /** Hold playback while another player (the range picker) is open. */
  paused: boolean;
  /** Playback received from the presenter. */
  remote: RefsPlayback | null;
  onPlayback: (state: RefsPlayback) => void;
  /** The review screen passes its shortcuts here. */
  keys: RefObject<((event: KeyboardEvent) => void) | null>;
};

/** A reference in the main pane, played on one clock with the panes beside it. It covers the paused work screen, which stays as it was. */
export function ReferenceCompare({ view, references, clips, versions, token, durations, onDuration, onTouch, onChange, onClosePane, onExit,
  dragged, onPlace, paused, remote, onPlayback, keys }: Props) {
  const [frame, setFrame] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [rate, setRate] = useState(1);
  const [loop, setLoop] = useState(true);
  const [showCuts, setShowCuts] = useState(false);
  /** Changes on every jump so a running clock restarts from the new frame. */
  const [jump, setJump] = useState(0);
  const [field, setField] = useState<string | null>(null);
  const position = useRef(0);

  const layout = layoutOf(view.layout);
  const sources = [...references, ...clips];
  const items = view.ids.map((id) => sources.find((item) => item.id === id) ?? null);
  const tracks = refTracks(view, sources, durations, FPS);
  const waiting = items.filter((item) => item?.kind === 'video' || item?.kind === 'youtube').length > tracks.length;
  const length = clockLength(tracks);
  const last = Math.max(0, length - 1);
  const segments = clipSegments(tracks, view.ids, versions);
  const shown = length ? Math.min(frame, last) : frame;

  function move(next: number) {
    position.current = next;
    setFrame(next);
    setJump((value) => value + 1);
  }
  function seek(next: number) {
    onTouch();
    setPlaying(false);
    move(limitFrame(next, { start: 0, end: last }));
  }
  function toggle() {
    if (length < 2) return;
    onTouch();
    if (!playing && shown >= last) move(0);
    setPlaying(!playing);
  }

  useEffect(() => { if (paused) setPlaying(false); }, [paused]);
  useEffect(() => {
    if (!playing || length < 2) return;
    let from = Math.min(position.current, length - 1);
    let started = performance.now();
    let raf = 0;
    const tick = (now: number) => {
      let next = from + Math.floor(Math.max(0, now - started) / 1000 * FPS * rate);
      if (next >= length) {
        if (!loop) { position.current = length - 1; setFrame(length - 1); setPlaying(false); return; }
        from = 0;
        started = now;
        next = 0;
      }
      if (next !== position.current) { position.current = next; setFrame(next); }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, length, rate, loop, jump]);

  // Mirror the presenter; small differences while playing are network delay, not a jump.
  useEffect(() => {
    if (!remote) return;
    setRate(remote.rate);
    setLoop(remote.loop);
    if (!remote.playing || !playing || Math.abs(position.current - remote.frame) > 8) move(remote.frame);
    setPlaying(remote.playing);
  }, [remote]); // eslint-disable-line react-hooks/exhaustive-deps

  const report = useRef(() => undefined as void);
  report.current = () => onPlayback({ frame: position.current, playing, rate, loop });
  useEffect(() => { report.current(); }, [playing, rate, loop, playing ? -1 : frame]);
  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(() => report.current(), 1000);
    return () => clearInterval(timer);
  }, [playing]);

  useEffect(() => {
    keys.current = (event) => {
      const key = event.key;
      if (key === ' ' || key === 'k' || key === 'K') toggle();
      else if (key === 'ArrowLeft' || key === ',') seek(shown - (event.shiftKey ? 10 : 1));
      else if (key === 'ArrowRight' || key === '.') seek(shown + (event.shiftKey ? 10 : 1));
      else if (key === 'Home') seek(0);
      else if (key === 'End') seek(last);
      else if (key === 'l' || key === 'L') { onTouch(); setLoop(!loop); }
      else if (key === 'Escape') onExit();
      else return;
      event.preventDefault();
    };
    return () => { keys.current = null; };
  });

  const choose = (index: number, id: string) => { onTouch(); onChange(setPane(view, index, id || null)); };

  return <div className="ref-compare" role="group" aria-label="레퍼런스 비교">
    <div className="stage split" style={{ gridTemplateAreas: layout.areas, gridTemplateColumns: layout.cols, gridTemplateRows: layout.rows }}>
      {items.map((item, index) => {
        const slot = REF_SLOTS[index];
        const style = { gridArea: slot.toLowerCase() };
        const label = <>
          <span className="tag ref-slot-name" data-slot={slot}>{slot}</span>
          <select className="select sm ref-compare-pick" aria-label={slot + ' 화면 레퍼런스'} title={item?.title ?? '레퍼런스 선택'}
            value={item?.id ?? ''} onChange={(event) => { if (event.target.value === 'work') onExit(); else choose(index, event.target.value); }}>
            {(index > 0 || !item) && <option value="">{item ? '화면 비우기' : '레퍼런스 선택'}</option>}
            {index === 0 && <option value="work">작업 영상으로 돌아가기</option>}
            {references.map((ref) => <option key={ref.id} value={ref.id}>{referenceOption(ref, versions)}</option>)}
            {index > 0 && clips.map((clip) => <option key={clip.id} value={clip.id}>{clip.title}</option>)}
          </select>
          <button className="btn sm" onClick={() => onClosePane(index)} title={index ? '이 화면 닫기' : '작업 영상으로 돌아가기'} aria-label={slot + ' 화면 닫기'}><I.X size={12} /></button>
        </>;
        if (!item) return <div key={slot} className="viewport ref-pane" style={style}>
          <div className="viewport-label">{label}</div>
          <div className="slot-empty"><I.Image size={26} /><strong>빈 화면</strong><span>위에서 선택하거나 레퍼런스를 끌어 놓으세요.</span></div>
        </div>;
        const range = tracks.find((track) => track.slot === slot)?.range;
        return <RefPane key={slot + item.id} style={style} item={item} token={token} label={label} onDuration={onDuration}
          sync={{ frame: shown, base: 0, playing: playing && !!range, rate, range }} />;
      })}
      {dragged && <ReferenceDropTargets item={dragged} areas={['a', 'b', 'c', 'd'].slice(0, layout.panes)} onPlace={onPlace} />}
    </div>
    {showCuts && tracks.length > 0 && <CompareRangesPanel tracks={tracks} frame={tracks[0].range.start + shown} waiting={waiting}
      note="가장 긴 구간 기준 재생 · 짧은 구간은 끝에서 대기"
      change={(track, next, previewEnd) => {
        const index = REF_SLOTS.indexOf(track.slot);
        onTouch();
        setPlaying(false);
        onChange({ ...view, cuts: view.ids.map((_, i) => i === index ? next : view.cuts[i] ?? null) });
        move(previewEnd ? next.end - next.start : 0);
      }}
      reset={() => { onTouch(); setPlaying(false); onChange({ ...view, cuts: view.ids.map(() => null) }); move(0); }}
      seek={(target) => seek(target - tracks[0].range.start)} />}
    <Timeline disabled={length < 2} frameCount={length} frame={shown} onSeek={seek} range={null} markers={[]} editing={false}
      segments={segments} segmentRow={segments.length > 0} selectedMotion={null}
      onSelectMotion={(motionId) => { const target = segments.find((segment) => segment.motionId === motionId); if (target) seek(target.start); }} />
    <div className="transport">
      <button className="btn ghost icon jump-end" disabled={length < 2} onClick={() => seek(0)} title="처음으로 (Home)"><I.ToStart size={15} /></button>
      <button className="btn ghost icon" disabled={length < 2} onClick={() => seek(shown - 1)} title="이전 프레임 (←)"><I.StepBack size={15} /></button>
      <button className="play" disabled={length < 2} onClick={toggle} title="재생/정지 (Space)" aria-label={playing ? '정지' : '재생'}>{playing ? <I.Pause size={16} /> : <I.Play size={16} />}</button>
      <button className="btn ghost icon" disabled={length < 2} onClick={() => seek(shown + 1)} title="다음 프레임 (→)"><I.StepForward size={15} /></button>
      <button className="btn ghost icon jump-end" disabled={length < 2} onClick={() => seek(last)} title="끝으로 (End)"><I.ToEnd size={15} /></button>
      <div className="frame-counter">
        <input aria-label="비교 프레임" inputMode="numeric" enterKeyHint="go" value={field ?? String(shown)} onFocus={() => setField(String(shown))}
          onChange={(event) => setField(event.target.value)}
          onBlur={() => { if (field?.trim() && Number.isInteger(Number(field)) && Number(field) !== shown) seek(Number(field)); setField(null); }}
          onKeyDown={(event) => { if (event.key === 'Enter') event.currentTarget.blur(); }} />
        <small>/ {last}f</small>
      </div>
      {waiting && <span className="muted" style={{ fontSize: 12 }}>영상 길이 확인 중…</span>}
      <span className="spacer" />
      <button className={`btn sm cut-toggle${showCuts ? ' active' : ''}`} aria-pressed={showCuts} disabled={!tracks.length} onClick={() => setShowCuts(!showCuts)}
        title="레퍼런스마다 비교할 재생 구간을 지정합니다"><I.Scissors size={13} />비교 구간</button>
      <button className={`btn icon${loop ? ' active' : ''}`} onClick={() => { onTouch(); setLoop(!loop); }} title="반복 재생 (L)" aria-pressed={loop}><I.Loop size={15} /></button>
      <select className="speed" value={rate} onChange={(event) => { onTouch(); setRate(Number(event.target.value)); }} title="재생 속도" aria-label="재생 속도">
        {SPEEDS.map((value) => <option key={value} value={value}>{value}×</option>)}
      </select>
      <button className="btn sm" onClick={onExit} title="작업 영상으로 돌아가기 (Esc)"><I.ChevronLeft size={13} />작업 영상</button>
    </div>
  </div>;
}
