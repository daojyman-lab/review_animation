'use client';

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent, type HTMLAttributes, type KeyboardEvent, type ReactNode } from 'react';
import { FPS as REF_FPS, type Reference, type Segment, type Version } from '@/lib/types';
import { defaultReferenceFilters, filterReferences, referenceScope, type ReferenceFilters } from './logic';
import { ZoomSurface } from './zoom-surface';
import { alignedFrame, type FrameRange } from './compare-ranges';
import { withShare } from '../api';
import { External, Film, Globe, Image as ImageIcon, Pen, Trash, X, Youtube } from '../icons';

import { loadYouTube, type YTPlayer } from './youtube-player';
import { clipFrames, clipSeconds, needsResync } from './reference-playback';
import { ReferenceMonitor } from './reference-monitor';
import { youtubeId } from '@/lib/youtube';

type ClipOptions = { start: number | null; end: number | null; sync?: RefSync | null; onDuration?: (seconds: number) => void };
type DragHandle = Pick<HTMLAttributes<HTMLElement>, 'draggable' | 'onDragStart' | 'onDragEnd'>;

/** YouTube embed that repeats only the chosen start–end range. */
export function YouTubeLoop({ videoId, start, end, sync, onDuration, background }: ClipOptions & { videoId: string; background?: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const readyPlayer = useRef<YTPlayer | null>(null);
  useEffect(() => {
    if (background) readyPlayer.current?.pauseVideo();
  }, [background]);
  // The iframe is long-lived. Never rebuild it when a playhead moves.
  const latest = useRef({ sync, onDuration });
  latest.current = { sync, onDuration };
  useEffect(() => {
    let player: YTPlayer | null = null;
    let timer = 0;
    let cancelled = false;
    const from = start ?? 0;
    let duration = 0;
    let lastRate = 1;
    let lastTarget = -1;
    let wasPlaying = false;
    let lastSeek = -Infinity;
    const update = () => {
      if (!player || cancelled) return;
      const { sync, onDuration } = latest.current;
      if (onDuration && !duration) {
        duration = player.getDuration();
        if (duration > 0) onDuration(duration);
      }
      const rate = sync?.rate ?? 1;
      if (rate !== lastRate) { player.setPlaybackRate(rate); lastRate = rate; }
      const time = player.getCurrentTime();
      if (!sync?.range) {
        lastTarget = -1;
        if (end !== null && time >= end) player.seekTo(from, true);
        return;
      }
      const target = alignedFrame(sync.frame, sync.base, sync.range);
      const running = sync.playing && target < sync.range.end;
      const seconds = (target + 0.5) / REF_FPS;
      const state = player.getPlayerState();
      if (!running && state !== 2) player.pauseVideo();
      const now = performance.now();
      if (target < lastTarget || (running ? state !== 3 && Math.abs(time - seconds) > 0.25 && now - lastSeek > 700 : wasPlaying || target !== lastTarget)) {
        lastSeek = now;
        player.seekTo(seconds, true);
      }
      if (running && state !== 1 && state !== 3) player.playVideo();
      lastTarget = target;
      wasPlaying = running;
    };
    void loadYouTube().then(() => {
      if (cancelled || !host.current || !window.YT) return;
      const mount = document.createElement('div');
      host.current.appendChild(mount);
      player = new window.YT.Player(mount, {
        videoId, width: '100%', height: '100%',
        playerVars: { start: Math.floor(from), rel: 0, modestbranding: 1, playsinline: 1, mute: 1 },
        events: {
          onReady: () => {
            if (cancelled) return;
            readyPlayer.current = player;
            player?.mute();
            update();
            timer = window.setInterval(update, 100);
          },
          onStateChange: (event: { data: number }) => { if (event.data === 0 && !latest.current.sync) { player?.seekTo(from, true); player?.playVideo(); } },
        },
      });
    }).catch(() => { if (host.current) host.current.textContent = '유튜브를 불러오지 못했습니다.'; });
    return () => { cancelled = true; clearInterval(timer); readyPlayer.current = null; player?.destroy(); if (host.current) host.current.innerHTML = ''; };
  }, [videoId, start, end]);
  return <div className="yt" ref={host} />;
}

/** Follow the review's playhead: `frame` of the main video, counted from `base` (the selected motion's first frame). */
export type RefSync = { frame: number; base: number; playing: boolean; rate: number; range?: FrameRange };

/** First and last 30fps frame of a clip's loop range. */
function loopFrames(from: number, end: number | null, duration: number) {
  const range = clipFrames(from, end, duration, REF_FPS);
  return { first: range.start, last: range.end };
}

/** Reference frame shown for a main-video frame when synced: the loop range repeats from `base`. */
export function syncedRefFrame(sync: Pick<RefSync, 'frame' | 'base'>, first: number, last: number) {
  const length = last - first + 1;
  return first + ((((sync.frame - sync.base) % length) + length) % length);
}

/**
 * Uploaded reference clip: muted, loops the chosen range, slow-motion speeds and frame-by-frame stepping.
 * With `sync` it stops running on its own and follows the main playhead frame by frame instead.
 */
export function VideoLoop({ src, start, end, sync = null, onDuration, background = false, dragHandle, solo, autoFocus = solo }: ClipOptions & { src: string; background?: boolean; dragHandle?: DragHandle; solo?: boolean; autoFocus?: boolean }) {
  const video = useRef<HTMLVideoElement>(null);
  const [rate, setRate] = useState(1);
  const [paused, setPaused] = useState(false);
  const lastTarget = useRef<number | null>(null);
  const lastSeek = useRef(-Infinity);
  const [frame, setFrame] = useState(0);
  const [ready, setReady] = useState(false);
  const [ratio, setRatio] = useState<number>();
  const synced = !!sync;
  useEffect(() => {
    if (autoFocus) video.current?.closest<HTMLElement>('.ref-video')?.focus({ preventScroll: true });
  }, [autoFocus]);
  // A split comparison should not also auto-play every clip in the dock.
  useEffect(() => {
    if (background) video.current?.pause();
  }, [background]);
  const from = start ?? 0;
  const [duration, setDuration] = useState(0);
  const range = clipFrames(start, end, duration, REF_FPS);
  const target = !sync ? frame : sync.range ? alignedFrame(sync.frame, sync.base, sync.range) : syncedRefFrame(sync, range.start, range.end);
  useEffect(() => {
    const el = video.current;
    if (!el) return;
    lastTarget.current = null;
    if (synced) {
      const loaded = () => { setDuration(el.duration); setReady(true); };
      if (el.readyState >= 1) loaded(); else setReady(false);
      el.addEventListener('loadedmetadata', loaded);
      return () => el.removeEventListener('loadedmetadata', loaded);
    }
    let raf = 0;
    const tick = () => {
      if (end !== null && !el.paused && el.currentTime >= end) el.currentTime = from;
      setFrame(Math.floor(el.currentTime * REF_FPS + 1e-3));
      raf = requestAnimationFrame(tick);
    };
    const onMeta = () => { if (from > 0) el.currentTime = from; setFrame(Math.floor(from * REF_FPS + 1e-3)); setReady(true); };
    const onEnded = () => { el.currentTime = from; void el.play().catch(() => undefined); };
    const onPlayback = () => {
      setPaused(el.paused);
      cancelAnimationFrame(raf);
      if (!el.paused) raf = requestAnimationFrame(tick);
    };
    onPlayback();
    setReady(el.readyState >= 1);
    el.addEventListener('loadedmetadata', onMeta);
    el.addEventListener('ended', onEnded);
    el.addEventListener('play', onPlayback);
    el.addEventListener('pause', onPlayback);
    return () => {
      cancelAnimationFrame(raf);
      el.removeEventListener('loadedmetadata', onMeta); el.removeEventListener('ended', onEnded);
      el.removeEventListener('play', onPlayback); el.removeEventListener('pause', onPlayback);
    };
  }, [src, from, end, synced]);
  useEffect(() => { if (video.current) video.current.playbackRate = sync ? sync.rate : rate; }, [rate, sync?.rate, synced, src]); // eslint-disable-line react-hooks/exhaustive-deps

  // Synced: line the clip up with the main playhead. While playing, only correct drift so playback stays smooth.
  useEffect(() => {
    const el = video.current;
    if (!el || !sync || !ready) return;
    const time = Math.min((target + 0.5) / REF_FPS, el.duration - 0.0001);
    const previous = lastTarget.current;
    lastTarget.current = target;
    if (sync.playing && (sync.range ? target < sync.range.end : range.end > range.start)) {
      const now = performance.now();
      if (needsResync(target, previous, el.currentTime * REF_FPS - 0.5, el.seeking, now - lastSeek.current)) {
        el.currentTime = time;
        lastSeek.current = now;
      }
      if (el.paused) void el.play().catch(() => undefined);
    } else {
      if (!el.paused) el.pause();
      if (Math.floor(el.currentTime * REF_FPS + 1e-3) !== target) el.currentTime = time;
      lastTarget.current = null;
    }
  }, [target, sync?.playing, sync?.range?.end, synced, ready, src, from, end, range.start, range.end]); // eslint-disable-line react-hooks/exhaustive-deps

  const seekFrame = (next: number) => {
    const el = video.current;
    if (!el) return;
    el.pause();
    // Aim at the middle of the frame so the decoder lands on the right picture.
    el.currentTime = (next + 0.5) / REF_FPS;
    setFrame(next);
  };
  const step = (delta: number) => {
    const el = video.current;
    if (!el) return;
    const { first, last } = loopFrames(from, end, el.duration);
    let next = Math.floor(el.currentTime * REF_FPS + 1e-3) + delta;
    if (next > last) next = first;
    if (next < first) next = last;
    seekFrame(next);
  };
  const toggle = () => {
    const el = video.current;
    if (!el || synced) return;
    if (el.paused) void el.play().catch(() => undefined); else el.pause();
  };
  const onKey = (event: KeyboardEvent) => {
    if (synced) return;
    const key = event.key;
    if (key === ',' || key === 'ArrowLeft') step(-1);
    else if (key === '.' || key === 'ArrowRight') step(1);
    else if (solo && ready && key === 'Home') seekFrame(range.start);
    else if (solo && ready && key === 'End') seekFrame(range.end);
    else if (key === ' ') toggle();
    else return;
    event.preventDefault();
    event.stopPropagation();
  };

  const clip = <video ref={video} src={src} muted autoPlay={!synced && !background} playsInline preload={background ? 'metadata' : 'auto'} onClick={toggle}
    {...dragHandle} title={dragHandle ? '클릭해서 재생·정지, 메인 화면으로 끌어서 보기' : undefined}
    onLoadedMetadata={(e) => {
      const el = e.currentTarget;
      if (el.videoHeight) setRatio(el.videoWidth / el.videoHeight);
      if (solo) setDuration(el.duration);
      onDuration?.(el.duration);
    }} />;
  return <div className={`ref-video${synced ? ' synced' : ''}`} tabIndex={synced ? -1 : 0} onKeyDown={onKey}>
    {onDuration ? <ZoomSurface ratio={ratio}>{clip}</ZoomSurface> : clip}
    {!synced && <div className="ref-video-speed">{[0.25, 0.5, 1].map((value) =>
      <button key={value} className={`btn sm${rate === value ? ' active' : ''}`} onClick={() => setRate(value)}>{value}x</button>)}
    </div>}
    <div className="ref-video-bar">
      {synced ? <span title="재생과 프레임 이동을 함께 따라갑니다">{sync?.range ? '함께 재생' : '메인 재생에 맞춤'}</span> : <>
        <button className="btn sm" title="이전 프레임 (, 또는 ←)" aria-label="이전 프레임" onClick={() => step(-1)}>◀︎ 1f</button>
        <button className="btn sm" title="재생/정지 (Space)" aria-label={paused ? '재생' : '정지'} onClick={toggle}>{paused ? '▶︎' : '❚❚'}</button>
        <button className="btn sm" title="다음 프레임 (. 또는 →)" aria-label="다음 프레임" onClick={() => step(1)}>1f ▶︎</button>
      </>}
      {solo ? <input type="range" className="spacer" aria-label="레퍼런스 재생 위치" disabled={!ready}
        min={range.start} max={range.end} value={frame} onChange={event => seekFrame(Number(event.target.value))} />
        : <span className="spacer" />}
      <span className="mono">{target}f</span>
    </div>
  </div>;
}

/** A reference filling a comparison pane or the standalone viewer. */
export function RefPane({ item, token, label, sync, style, onDuration, solo, autoFocus }: {
  item: Reference; token: string | null; label: ReactNode; sync: RefSync | null; style?: CSSProperties;
  solo?: boolean; autoFocus?: boolean;
  onDuration: (id: string, seconds: number) => void;
}) {
  const metadata = (seconds: number) => onDuration(item.id, seconds);
  return <div className="viewport ref-pane" style={style}>
    {label && <div className="viewport-label">{label}</div>}
    <div className="ref-pane-body">
      {item.kind === 'youtube' && <ZoomSurface key={item.id} interactive><YouTubeLoop videoId={item.url} start={item.start} end={item.end} sync={sync} onDuration={metadata} /></ZoomSurface>}
      {item.kind === 'image' && <ZoomSurface key={item.id}><img src={withShare(item.url, token)} alt={item.title} draggable={false} /></ZoomSurface>}
      {item.kind === 'video' && <VideoLoop key={item.id} src={withShare(item.url, token)} start={item.start} end={item.end} sync={sync} onDuration={metadata} solo={solo} autoFocus={autoFocus} />}
      {item.kind === 'link' && (item.embeddable
        ? <iframe src={item.url} title={item.title} sandbox="allow-scripts allow-same-origin allow-popups" />
        : <div className="empty"><span>이 페이지는 다른 사이트 안에 표시하는 것을 막고 있습니다.</span>
          <a className="btn sm" href={item.url} target="_blank" rel="noreferrer"><External size={13} />새 탭에서 열기</a></div>)}
    </div>
  </div>;
}

const fmt = (seconds: number | null) => seconds === null ? '끝' : timeText(seconds);

/** Move `dragged` next to `target` in a list of ids. */
export function moveId(order: string[], dragged: string, target: string, after: boolean): string[] {
  const rest = order.filter((value) => value !== dragged);
  const index = rest.indexOf(target);
  if (index < 0) return order;
  rest.splice(after ? index + 1 : index, 0, dragged);
  return rest;
}

export const REFERENCE_DRAG = 'application/x-frame-review-reference';
const canViewSolo = (item: Reference, panes: number) => panes === 1 && (item.kind === 'video' || item.kind === 'youtube');

function DragGrip() {
  return <svg aria-hidden width="14" height="20" viewBox="0 0 14 20" fill="currentColor">
    {[4, 10, 16].map(y => <g key={y}><circle cx="4" cy={y} r="1.7" /><circle cx="10" cy={y} r="1.7" /></g>)}
  </svg>;
}

/** This grid floats above the videos and iframes only while an in-app reference is being dragged. */
export function ReferenceDropTargets({ areas, item, onPlace, onView }: {
  /** Panes that accept the reference; a drop reports the index in this list. */
  areas: string[]; item: Reference; onPlace: (index: number, id: string) => void;
  /** Set on a single screen, where a clip replaces the work video instead of splitting it. */
  onView?: (id: string) => void;
}) {
  const [over, setOver] = useState<number | null>(null);
  const solo = !!onView && canViewSolo(item, 1);
  return <div className="ref-drop-grid">
    {areas.map((area, index) => <div key={area} style={{ gridArea: area }}
      className={`ref-drop-zone${over === index ? ' over' : ''}`}
      onDragOver={(event) => {
        if (!event.dataTransfer.types.includes(REFERENCE_DRAG)) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'copy';
        if (over !== index) setOver(index);
      }}
      onDragLeave={() => setOver(null)}
      onDrop={(event) => {
        event.preventDefault();
        const id = event.dataTransfer.getData(REFERENCE_DRAG);
        if (id !== item.id) return;
        if (solo) onView?.(id);
        else onPlace(index, id);
      }}>
      <div>
        <strong>{solo ? '작업 영상 자리에 레퍼런스 보기' : onView ? '비교 화면 열기' : area.toUpperCase() + ' 화면에 놓기'}</strong>
        <span>{item.title}</span>
      </div>
    </div>)}
  </div>;
}

/** Drag-to-reorder like a playlist: `handle` starts the drag, `target` is where it can be dropped. */
export function useDragReorder(onMove: (dragged: string, target: string, after: boolean) => void, onDrag?: (id: string | null) => void) {
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<{ id: string; after: boolean } | null>(null);
  const end = useCallback(() => { setDragging(null); setOver(null); onDrag?.(null); }, [onDrag]);
  // Dropping a card in a pane can unmount the source before its dragend event.
  useEffect(() => {
    if (!dragging) return;
    window.addEventListener('drop', end);
    window.addEventListener('dragend', end);
    return () => {
      window.removeEventListener('drop', end);
      window.removeEventListener('dragend', end);
      onDrag?.(null);
    };
  }, [dragging, end, onDrag]);
  return {
    dragging,
    handle: (id: string) => ({
      draggable: true,
      onDragStart: (event: DragEvent) => {
        // Native image drags can include both a URL and a file. Only transfer the reference id.
        event.dataTransfer.items.clear();
        event.dataTransfer.effectAllowed = onDrag ? 'copyMove' : 'move';
        event.dataTransfer.setData(REFERENCE_DRAG, id);
        setDragging(id);
        onDrag?.(id);
      },
      onDragEnd: end,
    }),
    target: (id: string) => ({
      'data-drop': over?.id === id ? (over.after ? 'after' : 'before') : undefined,
      'data-dragging': dragging === id ? 'true' : undefined,
      onDragOver: (event: DragEvent) => {
        if (!dragging) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'move';
        if (dragging === id) { if (over) setOver(null); return; }
        const box = event.currentTarget.getBoundingClientRect();
        const after = event.clientY > box.top + box.height / 2;
        if (over?.id !== id || over.after !== after) setOver({ id, after });
      },
      onDrop: (event: DragEvent) => {
        event.preventDefault();
        if (dragging && dragging !== id && over) onMove(dragging, id, over.after);
        end();
      },
    }),
  };
}

/** Name and scope of a reference in a picker. */
export function referenceOption(ref: Reference, versions: Version[]) {
  const version = versions.find((v) => v.id === ref.versionId);
  const segment = version?.segments.find((s) => s.motionId === ref.motionId);
  return `${ref.title} · ${[version ? 'V' + version.number : '공통', ref.frame != null ? ref.frame + 'f' : segment?.name].filter(Boolean).join(' / ')}`;
}

export function RefCard({ item, onClose, token, scopeLabel, dragHandle, dropTarget, background }: { background?: boolean; item: Reference; onClose?: () => void; token: string | null; scopeLabel: string; dragHandle?: DragHandle; dropTarget?: object }) {
  const icon = item.kind === 'youtube' ? <Youtube size={14} /> : item.kind === 'image' ? <ImageIcon size={14} /> : item.kind === 'video' ? <Film size={14} /> : <Globe size={14} />;
  const href = item.kind === 'youtube' ? `https://www.youtube.com/watch?v=${item.url}&t=${Math.floor(item.start ?? 0)}` : item.kind === 'image' || item.kind === 'video' ? withShare(item.url, token) : item.url;
  return <div className="ref-card" {...dropTarget}>
    <div className="ref-card-head">
      <div className="ref-card-title" {...dragHandle} title={dragHandle ? '메인 화면으로 끌어서 보거나 카드 순서 변경' : undefined}>
        {icon}<span title={item.title}>{item.title}</span>
        {dragHandle && <span className="drag-grip"><DragGrip />끌어서 보기</span>}
      </div>
      <a className="btn ghost icon sm" href={href} target="_blank" rel="noreferrer" title="새 탭에서 열기"><External size={13} /></a>
      {onClose && <button className="btn ghost icon sm" onClick={onClose} title="패널 닫기"><X size={13} /></button>}
    </div>
    <div className="ref-card-body">
      {item.kind === 'youtube' && <YouTubeLoop videoId={item.url} start={item.start} end={item.end} background={background} />}
      {item.kind === 'image' && <img {...dragHandle} src={withShare(item.url, token)} alt={item.title} tabIndex={0}
        title={dragHandle ? '뷰포트로 끌어서 비교 · Ctrl+C로 포즈 복사' : 'Ctrl+C로 포즈 복사'} />}
      {item.kind === 'video' && <VideoLoop src={withShare(item.url, token)} start={item.start} end={item.end} background={background} dragHandle={dragHandle} />}
      {item.kind === 'link' && (item.embeddable
        ? <div className="link-frame"><iframe src={item.url} title={item.title} sandbox="allow-scripts allow-same-origin allow-popups" /></div>
        : <div style={{ padding: 16, display: 'grid', gap: 8, background: 'var(--panel)' }}>
          <span className="hint">이 페이지는 다른 사이트 안에 표시하는 것을 막고 있습니다.</span>
          <a className="btn sm" href={item.url} target="_blank" rel="noreferrer"><External size={13} />새 탭에서 열기</a>
        </div>)}
    </div>
    <div className="ref-card-foot" {...dragHandle}>
      <span>{scopeLabel}</span>
      {(item.kind === 'youtube' || item.kind === 'video') && <><span className="spacer" /><span>반복 {fmt(item.start ?? 0)}–{fmt(item.end)}</span></>}
    </div>
  </div>;
}

function parseTime(value: string): number | null {
  if (!value.trim()) return null;
  const parts = value.trim().split(':').map(Number);
  if (parts.some((n) => !Number.isFinite(n))) return null;
  return parts.reduce((total, n) => total * 60 + n, 0);
}

type PanelProps = {
  references: Reference[];
  frame: number;
  onGoToPose: (frame: number) => void;
  segments: Segment[];
  versions: Version[];
  filters: ReferenceFilters;
  onFilter: (filters: ReferenceFilters) => void;
  currentVersionId: string | null;
  selectedMotion: string | null;
  canEdit: boolean;
  token: string | null;
  hidden: Set<string>;
  onToggleHidden: (id: string) => void;
  onAdd: (form: FormData, selection?: { range: FrameRange; duration: number; slot: number }) => Promise<boolean>;
  onPreview: () => void;
  onTrim: (item: Reference) => void;
  onDelete: (item: Reference) => void;
  onEdit: (item: Reference, patch: RefPatch) => Promise<boolean>;
  onDuplicate: (item: Reference, patch: RefPatch) => Promise<boolean>;
  onReorder: (dragged: string, target: string, after: boolean) => void;
  onReferenceDrag: (id: string | null) => void;
  onView: (id: string) => void;
  onCompare?: (slot: number, refId: string) => void;
  panes: number;
  /** Pane letters `onCompare` can fill, in the order of its slot numbers. */
  slots: string[];
};

export type RefPatch = { title?: string; url?: string; start?: number | null; end?: number | null; versionId?: string | null; motionId?: string | null; frame?: number | null };

export function ReferencesPanel({ references, frame, onGoToPose, segments, versions, filters, onFilter, currentVersionId, selectedMotion, canEdit, token, hidden, onToggleHidden, onAdd, onDelete, onEdit, onDuplicate, onReorder, onReferenceDrag, onView, onCompare, panes, slots, onPreview, onTrim }: PanelProps) {
  const [preview, setPreview] = useState<File | string | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [showAdd, setShowAdd] = useState(!onCompare && !references.length);
  const [mode, setMode] = useState<'url' | 'image' | 'video'>('url');
  const [url, setUrl] = useState('');
  const [title, setTitle] = useState('');
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [scope, setScope] = useState<string>('');
  // New references go to the version being viewed unless 공통 is picked.
  const [versionScope, setVersionScope] = useState<string>(currentVersionId ?? '');
  const [editing, setEditing] = useState<string | null>(null);
  const drag = useDragReorder(onReorder, onReferenceDrag);
  const [busy, setBusy] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const list = useMemo(() => filterReferences(versions, references, currentVersionId, filters),
    [versions, references, currentVersionId, filters]);
  const { versionId, motionId } = list.filters;
  function changeFilters(next: ReferenceFilters) {
    setEditing(null);
    onFilter(next.versionId === versionId ? next : referenceScope(versions, currentVersionId, next).filters);
  }
  const isYoutube = /youtu\.?be/.test(url);
  useEffect(() => { setSelectedFile(null); setStart(''); setEnd(''); }, [mode]);
  const addSegments = versions.find(v => v.id === versionScope)?.segments ?? segments;
  const defaultScope = addSegments.find(s => s.motionId === selectedMotion || (selectedMotion && s.mergedFrom.includes(selectedMotion)))?.motionId ?? '';
  useEffect(() => { setScope(defaultScope); }, [defaultScope, mode, versionScope]);
  useEffect(() => { setVersionScope(currentVersionId ?? ''); }, [currentVersionId]);

  const current = versions.find((v) => v.id === currentVersionId) ?? null;
  const versionName = (versionId: string | null) => versionId ? `V${versions.find((v) => v.id === versionId)?.number ?? '?'}` : '공통';
  const here = (item: Reference) => item.versionId === currentVersionId && item.frame === frame;
  const selected = (item: Reference) => selectedMotion && item.motionId && (!item.versionId || item.versionId === currentVersionId)
    && list.segmentOf(item)?.motionId === selectedMotion;
  const groups = versionId === 'all' ? [
    { key: 'common', label: '공통 (모든 버전)', items: list.items.filter(item => !item.versionId) },
    ...list.versions.map(v => ({ key: v.id, label: `V${v.number}${v.id === currentVersionId ? ' (지금 보는 버전)' : ''}`, items: list.items.filter(item => item.versionId === v.id) })),
  ] : [
    { key: 'here', label: `현재 프레임 · ${frame}f`, items: list.items.filter(here) },
    { key: 'sel', label: '선택한 구간', items: list.items.filter(selected) },
    { key: 'work', label: '작업 전체', items: list.items.filter(item => !item.motionId && item.frame == null) },
    { key: 'poses', label: '프레임 포즈', items: list.items.filter(item => item.frame != null && !here(item)).sort((a, b) => a.frame! - b.frame!) },
    { key: 'other', label: '동작 구간', items: list.items.filter(item => item.motionId && !selected(item)) },
  ];

  async function submit(selection?: { range: FrameRange; duration: number; slot: number }) {
    const form = new FormData();
    if (mode !== 'url') {
      const chosen = file.current?.files?.[0];
      if (!chosen) return false;
      form.set('file', chosen);
    }
    if (mode === 'video' || mode === 'url') {
      if (mode === 'url') form.set('url', url);
      const { start: s, end: e } = selection ? clipSeconds(selection.range, REF_FPS) : { start: parseTime(start), end: parseTime(end) };
      if (s !== null) form.set('start', String(s));
      if (e !== null) form.set('end', String(e));
    }
    form.set('title', title);
    if (mode === 'image' && scope === 'frame' && versionScope === currentVersionId) form.set('frame', String(frame));
    else if (scope !== 'frame') form.set('motionId', scope);
    form.set('versionId', versionScope);
    setBusy(true);
    const ok = await onAdd(form, selection);
    setBusy(false);
    if (ok) { setShowAdd(false); setSelectedFile(null); setUrl(''); setTitle(''); setStart(''); setEnd(''); if (file.current) file.current.value = ''; }
    return ok;
  }

  const previewSource = mode === 'video' ? selectedFile : mode === 'url' ? youtubeId(url) : null;
  return <div className="side-scroll">
    {preview && <ReferenceMonitor source={{ ...(typeof preview === 'string' ? { youtube: preview } : { file: preview }),
      title: title || (typeof preview === 'string' ? '유튜브 레퍼런스' : preview.name), start: parseTime(start), end: parseTime(end) }}
      slots={Math.max(1, panes - 1)} onClose={() => setPreview(null)}
      onImport={(range, duration, slot) => submit({ range, duration, slot })} />}
    {(references.length > 0 || canEdit) && <div className="side-section ref-filters">
      <div className="row">
        <strong>레퍼런스 <span className="mono">{list.items.length}</span><span className="muted"> / {references.length}</span></strong>
        <span className="spacer" />
        {references.length > 0 && <button className="btn sm ghost" aria-label="레퍼런스 필터 초기화"
          disabled={!versionId && !motionId} onClick={() => changeFilters(defaultReferenceFilters)}>초기화</button>}
        {canEdit && <button className="btn sm" aria-expanded={showAdd} aria-label={showAdd ? '추가 닫기' : '레퍼런스 추가'} onClick={() => setShowAdd(!showAdd)}>
          {showAdd ? '추가 닫기' : '+ 추가'}
        </button>}
      </div>
      {references.length > 0 && <div className="ref-selects">
        <select className="select sm" aria-label="레퍼런스 버전" value={versionId}
          onChange={event => changeFilters({ ...list.filters, versionId: event.target.value })}>
          <option value="">{current ? `V${current.number}` : '현재'} + 공통</option>
          <option value="all">전체 버전</option>
          <option value="common">공통만</option>
          {list.versions.map(v => <option key={v.id} value={v.id}>V{v.number}만{v.id === currentVersionId ? ' (현재)' : ''}</option>)}
        </select>
        <select className="select sm" aria-label="레퍼런스 구간" value={motionId}
          onChange={event => changeFilters({ ...list.filters, motionId: event.target.value })}>
          <option value="">전체 구간</option>
          <option value="general">작업 전체에 등록</option>
          <option value="poses">프레임 포즈</option>
          {list.motions.map(({ segment, number, shared }) => <option key={segment.motionId} value={segment.motionId}>
            {segment.name}{list.source || versions.length === 1 ? ` · ${segment.start}–${segment.end}f` : shared ? '' : ` · V${number}`}
          </option>)}
          <option value="unassigned">구간 미지정</option>
        </select>
      </div>}
    </div>}
    {canEdit && <div className="side-section" style={{ display: showAdd ? 'grid' : 'none', gap: 8 }}>
      {current && <span className="hint pose-hint">영상이나 이미지 위에서 <kbd>Ctrl+C</kbd>로 복사하고 <kbd>Ctrl+V</kbd>로 V{current.number} · {frame}f에 붙여넣으세요.</span>}
      <div className="tabs"><button aria-selected={mode === 'url'} onClick={() => setMode('url')}>유튜브 · 링크</button><button aria-selected={mode === 'video'} onClick={() => setMode('video')}>영상 파일</button><button aria-selected={mode === 'image'} onClick={() => setMode('image')}>포즈 이미지</button></div>
      {mode === 'url' ? <>
        <input className="input sm" placeholder="https://youtube.com/watch?v=… 또는 웹 주소" value={url} onChange={(event) => setUrl(event.target.value)} />
        {isYoutube && <div className="row">
          <input className="input sm" placeholder="시작 0:12" value={start} onChange={(event) => setStart(event.target.value)} />
          <span className="muted">–</span>
          <input className="input sm" placeholder="끝 0:18" value={end} onChange={(event) => setEnd(event.target.value)} />
        </div>}
      </> : mode === 'video' ? <>
        <input key="video" ref={file} type="file" onChange={event => setSelectedFile(event.target.files?.[0] ?? null)} accept="video/mp4,video/webm,video/quicktime,.mp4,.mov,.m4v,.webm" className="input sm" style={{ paddingTop: 3 }} />
        <div className="row">
          <input className="input sm" placeholder="반복 시작 0:02 (선택)" value={start} onChange={(event) => setStart(event.target.value)} />
          <span className="muted">–</span>
          <input className="input sm" placeholder="끝 0:05 (선택)" value={end} onChange={(event) => setEnd(event.target.value)} />
        </div>
      </> : <input key="image" ref={file} type="file" accept="image/png,image/jpeg,image/gif,image/webp" className="input sm" style={{ paddingTop: 3 }} />}
      {previewSource && <button className="btn sm ref-trim" disabled={busy} onClick={() => { onPreview(); setPreview(previewSource); }}>
        [ ] 구간 선택 후 가져오기
      </button>}
      <input className="input sm" placeholder="제목 (선택)" value={title} onChange={(event) => setTitle(event.target.value)} />
      <div className="row">
        <select className="select sm" value={versionScope} onChange={(event) => setVersionScope(event.target.value)} title="어느 버전의 레퍼런스인지">
          <option value="">공통 (모든 버전)</option>
          {[...versions].reverse().map((v) => <option key={v.id} value={v.id}>V{v.number}{v.id === currentVersionId ? ' (지금 버전)' : ''}</option>)}
        </select>
        <select className="select sm" value={scope} onChange={(event) => setScope(event.target.value)}>
          <option value="">작업 전체에 등록</option>
          {mode === 'image' && current && versionScope === currentVersionId && <option value="frame">현재 프레임 · {frame}f</option>}
          {addSegments.map((segment) => <option key={segment.motionId} value={segment.motionId}>구간 · {segment.name}</option>)}
        </select>
        <button className="btn primary sm" disabled={busy || (mode === 'url' && !url.trim())} onClick={() => void submit()}>추가</button>
      </div>
    </div>}
    {list.items.length > 0 && <p className="hint ref-drag-help">{panes === 1
        ? '영상 왼쪽의 점 6개를 누르거나 작업 화면으로 끌면 그 자리에 레퍼런스 영상이 표시됩니다.'
        : '레퍼런스를 비교할 화면에 끌어 놓으세요.'}</p>}
    {references.length > 0 && !list.items.length && <div className="side-section"><span className="hint">조건에 맞는 레퍼런스가 없습니다.</span></div>}
    {groups.map((group) => group.items.length > 0 && <div className="side-section" key={group.key}>
      <h4>{group.label}</h4>
      {group.items.map((item) => <div key={item.id} className="ref-list-entry" {...(canEdit ? drag.target(item.id) : {})}>
        <div className="ref-list-item" {...(editing !== item.id ? drag.handle(item.id) : {})}>
          {editing !== item.id && (canViewSolo(item, panes)
            ? <button type="button" className="drag-grip" title="클릭하거나 작업 화면으로 끌어서 보기"
                aria-label={item.title + ' 작업 영상 자리에 보기'} onClick={() => onView(item.id)}><DragGrip /></button>
            : <span className="drag-grip" title={canEdit ? '작업 화면으로 끌어서 보거나 목록 안에서 순서 바꾸기' : '작업 화면으로 끌어서 보기'}><DragGrip /></span>)}
          <span className="ref-icon">{item.kind === 'image' ? <img src={withShare(item.url, token)} alt={item.title} title="Ctrl+C로 포즈 복사" tabIndex={0} loading="lazy" draggable={false} /> : item.kind === 'youtube' ? <Youtube size={16} /> : item.kind === 'video' ? <Film size={16} /> : <Globe size={16} />}</span>
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ fontSize: 13, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={item.title}>{item.title}</div>
            <div className="hint">{versionId !== 'all' && <span className={`ref-ver${item.versionId ? '' : ' common'}`}>{versionName(item.versionId)}</span>}
              {item.frame == null ? (item.motionId ? list.segmentOf(item)?.name ?? '이전 구간' : '작업 전체') : item.versionId === currentVersionId
                ? <button className="frame-tag pose-jump" title="포즈 프레임으로 이동" onClick={() => onGoToPose(item.frame!)}>{item.frame}f</button>
                : `${item.frame}f`}
              {item.kind === 'youtube' || item.kind === 'video' ? ` · ${fmt(item.start ?? 0)}–${fmt(item.end)} 반복` : ''}</div>
          </div>
          {(item.kind === 'video' || item.kind === 'youtube') && <button className="btn sm ref-trim" title="미리 보고 구간 선택"
            aria-label={item.title + ' 구간 선택'} onClick={() => onTrim(item)}>[ ]</button>}
          {onCompare ? (slots.length < 2
            ? <button className="btn sm active" onClick={() => onCompare(0, item.id)}>비교</button>
            : <select className="select sm ref-slot" aria-label={item.title + ' 비교할 화면'} value=""
              onChange={(event) => onCompare(Number(event.target.value), item.id)}>
              <option value="" disabled>비교</option>
              {slots.map((slot, i) => <option key={slot} value={i}>{slot} 화면</option>)}
            </select>)
            : item.versionId && item.versionId !== currentVersionId
            ? <button className="btn sm" disabled title={`${versionName(item.versionId)}을(를) 볼 때 옆 패널에 띄울 수 있습니다`}>{versionName(item.versionId)} 전용</button>
            : item.frame != null && item.frame !== frame
            ? <button className="btn sm" onClick={() => onGoToPose(item.frame!)}>이동</button>
            : <button className={`btn sm${hidden.has(item.id) ? '' : ' active'}`} onClick={() => onToggleHidden(item.id)} title="옆 패널에 띄우기">{hidden.has(item.id) ? '띄우기' : '표시 중'}</button>}
          {canEdit && <button className={`btn ghost icon sm${editing === item.id ? ' active' : ''}`} title="편집" aria-label="편집" onClick={() => setEditing(editing === item.id ? null : item.id)}><Pen size={13} /></button>}
          {canEdit && <button className="btn ghost icon sm" title="삭제" onClick={() => { if (confirm('레퍼런스를 삭제할까요?')) onDelete(item); }}><Trash size={13} /></button>}
        </div>
        {editing === item.id && <RefEditor item={item} versions={versions} segments={segments} currentVersionId={currentVersionId}
          onCancel={() => setEditing(null)} onSave={async (patch) => { if (await onEdit(item, patch)) setEditing(null); }}
          onDuplicate={async (patch) => { if (await onDuplicate(item, patch)) setEditing(null); }} />}
      </div>)}
    </div>)}
    {references.length === 0 && <div className="empty"><h3>레퍼런스가 없습니다</h3><span>유튜브 구간, 영상 파일, 포즈 이미지, 참고 링크를 등록하면 영상 옆 패널에 함께 표시됩니다.</span></div>}
  </div>;
}

const timeText = (seconds: number | null) => {
  if (seconds === null) return '';
  const micros = Math.round(seconds * 1000000);
  const fraction = String(micros % 1000000).padStart(6, '0').replace(/0+$/, '');
  return Math.floor(micros / 60000000) + ':' + String(Math.floor(micros / 1000000) % 60).padStart(2, '0') + (fraction ? '.' + fraction : '');
};

function RefEditor({ item, versions, segments: currentSegments, currentVersionId, onCancel, onSave, onDuplicate }: {
  item: Reference; versions: Version[]; segments: Segment[]; currentVersionId: string | null;
  onCancel: () => void; onSave: (patch: RefPatch) => Promise<void>; onDuplicate: (patch: RefPatch) => Promise<void>;
}) {
  const [title, setTitle] = useState(item.title);
  const [url, setUrl] = useState(item.kind === 'youtube' ? `https://www.youtube.com/watch?v=${item.url}` : item.kind === 'link' ? item.url : '');
  const [start, setStart] = useState(item.start ? timeText(item.start) : '');
  const [end, setEnd] = useState(timeText(item.end));
  const [versionId, setVersionId] = useState(item.versionId ?? '');
  const [motionId, setMotionId] = useState(item.motionId ?? '');
  const [poseFrame, setPoseFrame] = useState(String(item.frame ?? ''));
  const [busy, setBusy] = useState(false);
  const hasUrl = item.kind === 'youtube' || item.kind === 'link';
  const hasRange = item.kind === 'video' || item.kind === 'youtube' || /youtu\.?be/.test(url);
  // A segment from an older version may not be in the current list; keep it selectable.
  const segments = versions.find(v => v.id === versionId)?.segments ?? currentSegments;
  const knownMotion = !motionId || segments.some(segment => segment.motionId === motionId);

  async function save(asCopy = false) {
    const patch: RefPatch = { title: asCopy && title === item.title ? undefined : title, versionId: versionId || null, motionId: motionId || null };
    if (item.kind === 'image') patch.frame = versionId && !motionId && poseFrame !== '' ? Number(poseFrame) : null;
    if (hasUrl) patch.url = url;
    if (hasRange) { patch.start = parseTime(start) ?? 0; patch.end = parseTime(end); }
    setBusy(true);
    await (asCopy ? onDuplicate(patch) : onSave(patch));
    setBusy(false);
  }

  return <div className="ref-editor" onKeyDown={(event) => { if (event.key === 'Escape') onCancel(); if (event.key === 'Enter' && (event.target as HTMLElement).tagName === 'INPUT') void save(); }}>
    <label>이름<input className="input sm" value={title} autoFocus onChange={(event) => setTitle(event.target.value)} /></label>
    {hasUrl && <label>주소<input className="input sm" value={url} onChange={(event) => setUrl(event.target.value)} /></label>}
    {hasRange && <label>반복 구간<div className="row">
      <input className="input sm" placeholder="시작 0:00" value={start} onChange={(event) => setStart(event.target.value)} />
      <span className="muted">–</span>
      <input className="input sm" placeholder="끝 (비우면 끝까지)" value={end} onChange={(event) => setEnd(event.target.value)} />
    </div></label>}
    <label>버전<select className="select sm" value={versionId} onChange={(event) => setVersionId(event.target.value)}>
      <option value="">공통 (모든 버전)</option>
      {[...versions].reverse().map((v) => <option key={v.id} value={v.id}>V{v.number}{v.id === currentVersionId ? ' (지금 버전)' : ''}</option>)}
    </select></label>
    {item.kind === 'image' && versionId && !motionId && <label>포즈 프레임 (비우면 버전 전체)
      <input className="input sm" type="number" min="0" step="1" value={poseFrame} onChange={e => setPoseFrame(e.target.value)} />
    </label>}
    <label>동작 구간<select className="select sm" value={motionId} onChange={(event) => setMotionId(event.target.value)}>
      <option value="">작업 전체</option>
      {!knownMotion && <option value={motionId}>이전 구간</option>}
      {segments.map((segment) => <option key={segment.motionId} value={segment.motionId}>{segment.name}</option>)}
    </select></label>
    <div className="row" style={{ justifyContent: 'flex-end' }}>
      <button className="btn sm" disabled={busy || !title.trim() || (hasUrl && !url.trim())} onClick={() => void save(true)}
        title="원본은 그대로 두고, 지금 적은 내용(반복 구간·동작 구간 등)으로 복사본을 하나 더 만듭니다">복제로 저장</button>
      <span className="spacer" />
      <button className="btn sm" onClick={onCancel}>취소</button>
      <button className="btn primary sm" disabled={busy || !title.trim() || (hasUrl && !url.trim())} onClick={() => void save()}>저장</button>
    </div>
  </div>;
}
