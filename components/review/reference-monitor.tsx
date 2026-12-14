'use client';

import { useEffect, useRef, useState } from 'react';
import { FPS } from '@/lib/types';
import { Modal } from '../ui';
import { Play, Pause, StepBack, StepForward, Loop } from '../icons';
import { clipFrames, markFrame } from './reference-playback';
import { limitFrame, type FrameRange } from './compare-ranges';
import { loadYouTube, type YTPlayer } from './youtube-player';

type Source = { title: string; start: number | null; end: number | null } &
  ({ file: File } | { src: string } | { youtube: string });

type Props = {
  source: Source;
  initial?: FrameRange;
  slots?: number;
  slot?: number;
  canSave?: boolean;
  onClose: () => void;
  onImport: (range: FrameRange, duration: number, slot: number, save: boolean) => Promise<boolean>;
};

function timecode(frame: number) {
  const seconds = Math.floor(frame / FPS);
  return [Math.floor(seconds / 60), seconds % 60, frame % FPS].map(n => String(n).padStart(2, '0')).join(':');
}

export function ReferenceMonitor({ source, initial, slots = 0, slot = 0, canSave, onClose, onImport }: Props) {
  const video = useRef<HTMLVideoElement>(null);
  const host = useRef<HTMLDivElement>(null);
  const track = useRef<HTMLDivElement>(null);
  const dragOffset = useRef(0);
  const youtube = useRef<YTPlayer | null>(null);
  const [duration, setDuration] = useState(0);
  const [frame, setFrame] = useState(0);
  const [marks, setMarks] = useState<FrameRange>({ start: 0, end: 0 });
  const [playing, setPlaying] = useState(false);
  const [loop, setLoop] = useState(false);
  const [target, setTarget] = useState(slot);
  const [save, setSave] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const bounds = clipFrames(0, null, duration, FPS);
  const ready = duration > 0 && !error;
  const isYT = 'youtube' in source;
  const file = 'file' in source ? source.file : undefined;
  const src = 'src' in source ? source.src : undefined;
  const videoId = 'youtube' in source ? source.youtube : undefined;

  function pause() {
    video.current?.pause();
    youtube.current?.pauseVideo();
    setPlaying(false);
  }
  function position(value: number) {
    const next = limitFrame(value, bounds);
    const seconds = Math.min(duration - 0.0001, (next + 0.5) / FPS);
    if (video.current) video.current.currentTime = Math.max(0, seconds);
    youtube.current?.seekTo(seconds, true);
    setFrame(next);
  }
  function seek(value: number) {
    pause();
    position(value);
  }
  function toggle() {
    if (!ready) return;
    if (playing) { pause(); return; }
    if (loop && (frame < marks.start || frame >= marks.end)) position(marks.start);
    else if (frame >= bounds.end) position(0);
    if (video.current) void video.current.play().catch(() => setPlaying(false));
    youtube.current?.playVideo();
    setPlaying(true);
  }
  function mark(part: 'start' | 'end', at = frame) {
    setMarks(previous => markFrame(previous, part, at));
  }

  useEffect(() => {
    const el = video.current;
    const container = host.current;
    let active = true;
    let player: YTPlayer | undefined;
    let url: string | undefined;
    let poll = 0;
    let initialized = false;
    function fail() { window.clearInterval(poll); if (active) setError('영상을 열 수 없습니다. 파일 형식이나 재생 권한을 확인해 주세요.'); }
    function init(length: number) {
      if (!active) return;
      if (!Number.isFinite(length) || length <= 0) { fail(); return; }
      const range = clipFrames(source.start, source.end, length, FPS);
      const next = initial ?? range;
      initialized = true;
      clearInterval(poll);
      setDuration(length);
      setMarks(next);
      setFrame(next.start);
      const start = (next.start + 0.5) / FPS;
      if (el) el.currentTime = start;
      if (player && next.start > 0) player.seekTo(start, true);
    }
    if (el) {
      el.onloadedmetadata = () => init(el.duration);
      el.onerror = fail;
      el.src = file ? (url = URL.createObjectURL(file)) : src!;
    } else if (container && videoId) {
      void loadYouTube().then(() => {
        if (!active || !window.YT) return;
        const mount = container.appendChild(document.createElement('div'));
        player = new window.YT.Player(mount, {
          videoId, width: '100%', height: '100%',
          playerVars: { playsinline: 1, controls: 0, rel: 0, mute: 1, disablekb: 1 },
          events: {
            onError: fail,
            onReady: () => {
              if (!active || !player) return;
              youtube.current = player;
              player.mute();
              const readDuration = () => {
                const length = player?.getDuration();
                if (length && Number.isFinite(length)) init(length);
              };
              poll = window.setInterval(readDuration, 200);
              readDuration();
            },
          },
        });
      }).catch(fail);
    }
    const timeout = window.setTimeout(() => {
      if (active && !initialized) fail();
    }, 20000);
    return () => {
      active = false;
      clearTimeout(timeout);
      clearInterval(poll);
      player?.destroy();
      youtube.current = null;
      if (el) { el.onloadedmetadata = null; el.onerror = null; el.removeAttribute('src'); el.load(); }
      if (url) URL.revokeObjectURL(url);
    };
  }, [file, src, videoId, source.start, source.end, initial?.start, initial?.end]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const tick = () => {
      const time = video.current?.currentTime ?? youtube.current?.getCurrentTime() ?? 0;
      const next = Math.floor(time * FPS + 1e-3);
      const ended = video.current?.ended || youtube.current?.getPlayerState() === 0;
      if (loop && (next > marks.end || ended)) {
        position(marks.start);
        if (ended) {
          if (video.current) void video.current.play().catch(() => setPlaying(false));
          youtube.current?.playVideo();
        }
      } else if (ended) { setFrame(bounds.end); setPlaying(false); return; }
      else setFrame(Math.min(bounds.end, next));
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, loop, marks, duration]); // eslint-disable-line react-hooks/exhaustive-deps

  // Capture shortcuts only while this monitor is open. The review timeline uses [ and ] too.
  function handleKey(event: KeyboardEvent) {
    if (!ready || busy || event.ctrlKey || event.altKey || event.metaKey || event.isComposing) return;
    if (event.target instanceof HTMLSelectElement) return;
    if (event.key === '[' || event.code === 'BracketLeft' || event.code === 'KeyI') mark('start');
    else if (event.key === ']' || event.code === 'BracketRight' || event.code === 'KeyO') mark('end');
    else if (event.key === 'ArrowLeft' || event.key === ',') seek(frame - 1);
    else if (event.key === 'ArrowRight' || event.key === '.') seek(frame + 1);
    else if (event.key === ' ' && !(event.target instanceof HTMLInputElement && event.target.type === 'checkbox')) toggle();
    else return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }
  const key = useRef(handleKey);
  key.current = handleKey;
  useEffect(() => {
    const handler = (event: KeyboardEvent) => key.current(event);
    window.addEventListener('keydown', handler, true);
    return () => window.removeEventListener('keydown', handler, true);
  }, []);

  async function apply() {
    if (!ready || busy) return;
    pause();
    setBusy(true);
    try { if (await onImport(marks, duration, target, save)) onClose(); }
    finally { setBusy(false); }
  }
  const pct = (f: number) => (f * 100 / Math.max(1, bounds.end)) + '%';
  return <Modal wide title="레퍼런스 구간 선택" onClose={() => { if (!busy) onClose(); }}>
    <div className="source-monitor">
      <div className="source-name">{source.title}</div>
      <div className="source-preview">
        {isYT ? <div className="yt" ref={host} /> : <video ref={video} preload="auto" playsInline muted onClick={toggle} />}
        {!ready && <span role="status">{error || '영상을 불러오는 중…'}</span>}
      </div>
      <fieldset disabled={!ready || busy}>
        <div className="source-readout"><b>{timecode(frame)} · {frame}f</b><span>{timecode(bounds.end)} · {FPS}fps</span></div>
        <div className="source-track" ref={track}>
          <div className="source-selection" style={{ left: pct(marks.start), right: bounds.end ? pct(bounds.end - marks.end) : '100%' }} />
          <input type="range" min={0} max={bounds.end} value={frame} step={1} aria-label="레퍼런스 재생 위치"
            onChange={(e) => seek(Number(e.target.value))} />
          <i style={{ left: pct(frame) }} />
          {(['start', 'end'] as const).map(part => <button key={part} className={'source-handle ' + part}
            aria-label={part === 'start' ? '시작점 이동' : '끝점 이동'} style={{ left: pct(marks[part]) }}
            onClick={() => seek(marks[part])}
            onPointerDown={event => {
              if (event.button !== 0 || !event.isPrimary) return;
              pause();
              const rect = track.current!.getBoundingClientRect();
              dragOffset.current = event.clientX - rect.left - rect.width * marks[part] / Math.max(1, bounds.end);
              event.currentTarget.setPointerCapture(event.pointerId);
            }}
            onPointerMove={event => {
              if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
              const rect = track.current!.getBoundingClientRect();
              const point = Math.round((event.clientX - rect.left - dragOffset.current) / rect.width * bounds.end);
              const at = part === 'start' ? Math.max(0, Math.min(marks.end, point)) : Math.min(bounds.end, Math.max(marks.start, point));
              mark(part, at);
              position(at);
            }}
            onKeyDown={event => {
              if (event.key !== 'Home' && event.key !== 'End') return;
              event.preventDefault();
              const next = event.key === 'Home' ? 0 : bounds.end;
              mark(part, next);
              seek(next);
            }} />)}
        </div>
        <div className="source-controls">
          <button title="시작점 지정 ([ 또는 I)" aria-label="시작점 지정" onClick={() => mark('start')}>[</button>
          <button title="이전 프레임" onClick={() => seek(frame - 1)}><StepBack /></button>
          <button className="source-play" aria-label={playing ? '일시 정지' : '미리보기 재생'} onClick={toggle}>{playing ? <Pause /> : <Play />}</button>
          <button title="다음 프레임" onClick={() => seek(frame + 1)}><StepForward /></button>
          <button title="끝점 지정 (] 또는 O)" aria-label="끝점 지정" onClick={() => mark('end')}>]</button>
          <button aria-label="선택 구간 반복" aria-pressed={loop} onClick={() => { if (!loop) seek(marks.start); setLoop(!loop); }}><Loop /></button>
        </div>
        <div className="source-marks">
          <button onClick={() => seek(marks.start)} title="시작점으로 이동">시작 <b>{marks.start}f</b></button>
          <strong>{marks.end - marks.start + 1} 프레임</strong>
          <button onClick={() => seek(marks.end)} title="끝점으로 이동">끝 <b>{marks.end}f</b></button>
        </div>
        <p className="hint">재생 바를 움직여 [ 로 시작, ] 로 끝을 지정하세요. 양쪽 프레임이 모두 포함됩니다.</p>
        {canSave && <label className="row"><input type="checkbox" checked={save} onChange={e => setSave(e.target.checked)} />레퍼런스의 기본 반복 구간으로 저장</label>}
        <div className="row">
          <button className="btn ghost" onClick={() => { setMarks(bounds); seek(0); }}>초기화</button>
          <span className="spacer" />
          {slots > 1 && <select className="select" aria-label="가져올 화면" value={target} onChange={e => setTarget(Number(e.target.value))}>
            {['B', 'C', 'D'].slice(0, slots).map((name, index) => <option key={name} value={index}>{name} 화면</option>)}
          </select>}
          <button className="btn primary" onClick={() => void apply()}>{busy ? '처리 중…' : '구간 가져오기'}</button>
        </div>
      </fieldset>
    </div>
  </Modal>;
}
