'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { FPS } from '@/lib/types';

/**
 * Frame-accurate control over an HTML video element for constant 30fps MP4s.
 * Frames are expressed on the shot timeline: a camera view with an offset of 12
 * shows its own frame 0 at timeline frame 12.
 */
export class FramePlayer {
  video: HTMLVideoElement | null = null;
  frameCount = 1;
  offset = 0;
  range = { start: 0, end: 0 };
  loop = false;
  rate = 1;
  frame = 0;
  playing = false;
  listeners = new Set<() => void>();
  /** Preview frames for scrubbing while an exact seek finishes. */
  readonly cache = new FrameCache();
  private scrubCanvas: HTMLCanvasElement | null = null;
  private pendingTime: number | null = null;
  private callback = 0;
  private raf = 0;

  get first() { return this.offset; }
  get last() { return this.offset + this.frameCount - 1; }

  emit() { this.listeners.forEach((listener) => listener()); }

  attach(video: HTMLVideoElement | null) {
    if (this.video === video) return;
    this.stopLoop();
    if (this.video) {
      // A split pane may be removed or replaced by a reference mid-playback.
      this.playing = false;
      this.video.pause();
      this.video.removeEventListener('ended', this.handleEnded);
      this.video.removeEventListener('pause', this.handlePause);
      this.video.removeEventListener('seeked', this.handleSeeked);
      this.video.removeEventListener('loadeddata', this.handleLoaded);
    }
    this.cache.clear();
    this.video = video;
    this.pendingTime = null;
    this.hideScrub();
    if (video) {
      video.playbackRate = this.rate;
      video.addEventListener('ended', this.handleEnded);
      video.addEventListener('pause', this.handlePause);
      video.addEventListener('seeked', this.handleSeeked);
      video.addEventListener('loadeddata', this.handleLoaded);
      if (video.readyState >= 2) this.handleLoaded();
    }
  }

  /** Canvas laid over the video that shows cached frames while scrubbing. */
  attachScrubCanvas(canvas: HTMLCanvasElement | null) {
    this.scrubCanvas = canvas;
    this.hideScrub();
  }

  private handleLoaded = () => {
    const video = this.video;
    if (video?.currentSrc) {
      this.cache.prefetch(video.currentSrc, this.frameCount, video.videoWidth, video.videoHeight, () => this.playing);
      if (!video.seeking) this.cache.capture(video, this.frameFor(video.currentTime) - this.offset);
    }
  };

  /** A seek finished: jump straight to the newest requested frame, or reveal the real video. */
  private handleSeeked = () => {
    const video = this.video;
    if (!video) return;
    if (this.pendingTime !== null) {
      video.currentTime = this.pendingTime;
      this.pendingTime = null;
      return;
    }
    if (!this.playing) {
      this.hideScrub();
      this.cache.capture(video, this.frameFor(video.currentTime) - this.offset);
    }
  };

  private requestTime(seconds: number) {
    const video = this.video;
    if (!video) return;
    // While the decoder is busy, remember only the latest target instead of queueing every step.
    if (video.seeking) this.pendingTime = seconds;
    else { this.pendingTime = null; video.currentTime = seconds; }
  }

  private showScrub(frame: number) {
    const canvas = this.scrubCanvas;
    const image = this.cache.get(frame - this.offset);
    if (!canvas) return;
    if (!image) { this.hideScrub(); return; }
    if (canvas.width !== image.width || canvas.height !== image.height) { canvas.width = image.width; canvas.height = image.height; }
    canvas.getContext('2d')?.drawImage(image, 0, 0);
    canvas.style.visibility = 'visible';
  }

  private hideScrub() {
    if (this.scrubCanvas) this.scrubCanvas.style.visibility = 'hidden';
  }

  private handleEnded = () => {
    if (this.loop && this.playing) this.restartLoop();
    else this.finish(this.last);
  };

  private handlePause = () => {
    if (this.playing && this.video?.paused && !this.video.ended) {
      // Paused by the browser (e.g. tab hidden): reflect it.
      this.playing = false;
      this.stopLoop();
      this.emit();
    }
  };

  private timeFor(frame: number) {
    const local = Math.min(this.frameCount - 1, Math.max(0, frame - this.offset));
    return (local + 0.5) / FPS;
  }

  private frameFor(seconds: number) {
    const local = Math.min(this.frameCount - 1, Math.max(0, Math.floor(seconds * FPS + 1e-3)));
    return local + this.offset;
  }

  /** Whether the timeline frame exists in this file (camera views may start later). */
  covers(frame: number) { return frame >= this.first && frame <= this.last; }

  seek(frame: number) {
    const target = Math.round(frame);
    this.pauseInternal();
    this.frame = target;
    if (this.video && this.covers(target)) {
      const time = this.timeFor(target);
      if (Math.abs(this.video.currentTime - time) > 1e-4 || this.video.seeking) {
        this.showScrub(target);
        this.requestTime(time);
      }
    } else this.hideScrub();
    this.emit();
  }

  play() {
    const video = this.video;
    if (!video) return;
    const { start, end } = this.playbackRange();
    if (this.frame >= end || this.frame < start) {
      this.frame = start;
      video.currentTime = this.timeFor(start);
    } else if (this.pendingTime !== null) video.currentTime = this.pendingTime;
    this.pendingTime = null;
    this.hideScrub();
    this.playing = true;
    video.playbackRate = this.rate;
    this.updateLoop(video);
    void video.play().catch(() => { this.playing = false; this.emit(); });
    this.startLoop();
    this.emit();
  }

  pause() {
    if (!this.playing) return;
    this.pauseInternal();
    // Snap to the displayed frame so stepping continues from what the reviewer saw.
    this.seek(this.frame);
  }

  toggle() { if (this.playing) this.pause(); else this.play(); }

  setRate(rate: number) {
    this.rate = rate;
    if (this.video) this.video.playbackRate = rate;
    this.emit();
  }

  playbackRange() {
    const start = Math.max(this.first, this.range.start);
    const end = Math.min(this.last, this.range.end);
    return end >= start ? { start, end } : { start: this.first, end: this.last };
  }

  private pauseInternal() {
    this.playing = false;
    this.stopLoop();
    this.video?.pause();
  }

  private finish(frame: number) {
    this.pauseInternal();
    this.seek(frame);
  }

  private restartLoop() {
    const video = this.video;
    if (!video) return;
    const { start } = this.playbackRange();
    this.frame = start;
    video.currentTime = this.timeFor(start);
    void video.play().catch(() => undefined);
    this.emit();
  }

  // Let the media pipeline loop full clips. Trimmed ranges and synchronized
  // comparisons still need the review timeline to own the restart.
  private updateLoop(video: HTMLVideoElement) {
    const { start, end } = this.playbackRange();
    const native = this.loop && start === this.first && end === this.last &&
      Math.abs(video.duration * FPS - this.frameCount) < 0.51;
    if (video.loop !== native) video.loop = native;
  }

  private onFrame(seconds: number) {
    if (!this.playing) return;
    const current = this.frameFor(seconds);
    const { end } = this.playbackRange();
    if (current > end) {
      if (this.loop) this.restartLoop();
      else this.finish(end);
      return;
    }
    if (current !== this.frame) {
      this.frame = current;
      this.emit();
    }
  }

  private startLoop() {
    this.stopLoop();
    const video = this.video;
    if (!video) return;
    if ('requestVideoFrameCallback' in video) {
      const tick = (_now: number, metadata: VideoFrameCallbackMetadata) => {
        this.onFrame(metadata.mediaTime);
        if (this.playing && this.video === video) {
          this.updateLoop(video);
          this.callback = video.requestVideoFrameCallback(tick);
          this.cache.capture(video, this.frameFor(metadata.mediaTime) - this.offset);
        }
      };
      this.callback = video.requestVideoFrameCallback(tick);
    } else {
      const tick = () => {
        this.onFrame((video as HTMLVideoElement).currentTime);
        if (this.playing) this.raf = requestAnimationFrame(tick);
      };
      this.raf = requestAnimationFrame(tick);
    }
  }

  private stopLoop() {
    const video = this.video;
    if (video && this.callback && 'cancelVideoFrameCallback' in video) video.cancelVideoFrameCallback(this.callback);
    if (this.raf) cancelAnimationFrame(this.raf);
    this.callback = 0;
    this.raf = 0;
  }
}

export function usePlayer() {
  const player = useRef<FramePlayer>(null as unknown as FramePlayer);
  if (!player.current) player.current = new FramePlayer();
  const [, force] = useState(0);
  useEffect(() => {
    const listener = () => force((n) => n + 1);
    const current = player.current;
    current.listeners.add(listener);
    return () => { current.listeners.delete(listener); };
  }, []);
  const ref = useCallback((video: HTMLVideoElement | null) => player.current.attach(video), []);
  const scrubRef = useCallback((canvas: HTMLCanvasElement | null) => player.current.attachScrubCanvas(canvas), []);
  return { player: player.current, ref, scrubRef };
}

const CACHE_BUDGET = 192 * 1024 * 1024;

/**
 * Reuse the frames the visible video already decoded. A second hidden video would
 * compete for the decoder and the connection, and break the browser's cached copy
 * of the file. It remains only for browsers without transferable frames.
 */
export class FrameCache {
  private frames = new Map<number, HTMLCanvasElement | ImageBitmap>();
  private worker: Worker | null = null;
  private busy = false;
  private src = '';
  private token = 0;
  progress = 0;

  get(frame: number) { return this.frames.get(frame); }

  clear() {
    this.token++;
    this.worker?.terminate();
    this.worker = null;
    this.busy = false;
    for (const image of this.frames.values()) if ('close' in image) image.close();
    this.frames.clear();
    this.src = '';
    this.progress = 0;
  }

  capture(video: HTMLVideoElement, index: number) {
    if (!this.worker || this.busy || video.seeking || video.readyState < 2 || this.frames.has(index)) return;
    // Never queue decoder surfaces. If resizing is slow, prioritize playback
    // and fill the missed preview on a later pass.
    let frame: VideoFrame | undefined;
    try {
      frame = new VideoFrame(video);
      const actual = Math.round(frame.timestamp * FPS / 1_000_000);
      if (actual !== index) return;
      this.worker.postMessage({ frame, index }, [frame]);
      this.busy = true;
    } catch {
      this.worker.terminate();
      this.worker = null;
    } finally { frame?.close(); }
  }

  prefetch(src: string, frameCount: number, videoWidth: number, videoHeight: number, playing: () => boolean) {
    if (!src || src === this.src || typeof document === 'undefined' || !videoWidth) return;
    this.clear();
    this.src = src;
    const token = this.token;
    const aspect = videoHeight / videoWidth;
    const mobile = window.matchMedia('(max-width: 1100px)').matches;
    const budget = mobile ? CACHE_BUDGET / 6 : CACHE_BUDGET;
    const fit = Math.sqrt(budget / 4 / Math.max(1, frameCount) / aspect);
    const width = Math.max(1, Math.floor(Math.min(videoWidth, mobile ? 480 : 960, fit)));
    const height = Math.max(1, Math.round(width * aspect));
    if (typeof VideoFrame !== 'undefined' &&
        typeof OffscreenCanvas !== 'undefined' && 'requestVideoFrameCallback' in HTMLVideoElement.prototype) {
      try {
        const worker = new Worker(new URL('./preview.worker.ts', import.meta.url), { type: 'module' });
        this.worker = worker;
        worker.onmessage = ({ data }: MessageEvent<{ index: number; image: ImageBitmap }>) => {
          if (worker !== this.worker) { data.image.close(); return; }
          this.busy = false;
          this.frames.set(data.index, data.image);
          this.progress = this.frames.size / frameCount;
        };
        worker.onerror = () => {
          worker.terminate();
          if (worker === this.worker) this.worker = null;
        };
        worker.postMessage({ width, height });
        return;
      } catch {
        this.worker?.terminate();
        this.worker = null;
      }
    }
    const video = document.createElement('video');
    video.muted = true;
    video.preload = 'auto';
    video.playsInline = true;
    video.src = src;
    const done = () => { video.removeAttribute('src'); video.load(); };
    const wait = (event: string) => new Promise<boolean>((resolve) => {
      const ok = () => { cleanup(); resolve(true); };
      const fail = () => { cleanup(); resolve(false); };
      const timer = setTimeout(fail, 5000);
      const cleanup = () => { clearTimeout(timer); video.removeEventListener(event, ok); video.removeEventListener('error', fail); };
      video.addEventListener(event, ok);
      video.addEventListener('error', fail);
    });
    void (async () => {
      if (video.readyState < 1 && !(await wait('loadedmetadata'))) return done();
      for (let frame = 0; frame < frameCount; frame++) {
        // Leave decoder time to the visible videos. Resume the cache at the next missing frame.
        while (token === this.token && (playing() || document.hidden)) {
          await new Promise(resolve => setTimeout(resolve, 200));
        }
        if (token !== this.token) return done();
        video.currentTime = (frame + 0.5) / FPS;
        if (!(await wait('seeked'))) return done();
        if (token !== this.token) return done();
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        canvas.getContext('2d')?.drawImage(video, 0, 0, width, height);
        this.frames.set(frame, canvas);
        this.progress = (frame + 1) / frameCount;
      }
      done();
    })();
  }
}
