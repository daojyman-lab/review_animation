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
  private callback = 0;
  private raf = 0;

  get first() { return this.offset; }
  get last() { return this.offset + this.frameCount - 1; }

  emit() { this.listeners.forEach((listener) => listener()); }

  attach(video: HTMLVideoElement | null) {
    if (this.video === video) return;
    this.stopLoop();
    this.video = video;
    if (video) {
      video.playbackRate = this.rate;
      video.addEventListener('ended', this.handleEnded);
      video.addEventListener('pause', this.handlePause);
    }
  }

  private handleEnded = () => {
    if (this.loop && this.playing) this.restartLoop();
    else this.finish(this.last);
  };

  private handlePause = () => {
    if (this.playing && this.video && !this.video.ended) {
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
      this.video.currentTime = this.timeFor(target);
    }
    this.emit();
  }

  play() {
    const video = this.video;
    if (!video) return;
    const { start, end } = this.playbackRange();
    if (this.frame >= end || this.frame < start) {
      this.frame = start;
      video.currentTime = this.timeFor(start);
    }
    this.playing = true;
    video.playbackRate = this.rate;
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
        if (this.playing) this.callback = video.requestVideoFrameCallback(tick);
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
  return { player: player.current, ref };
}
