declare global {
  interface Window { YT?: { Player: new (el: HTMLElement, options: object) => YTPlayer }; onYouTubeIframeAPIReady?: () => void }
}
export type YTPlayer = {
  getCurrentTime(): number; getDuration(): number; getPlayerState(): number;
  seekTo(seconds: number, allow: boolean): void; setPlaybackRate(rate: number): void;
  playVideo(): void; pauseVideo(): void; destroy(): void; mute(): void;
};

let apiPromise: Promise<void> | null = null;
export function loadYouTube(): Promise<void> {
  if (window.YT?.Player) return Promise.resolve();
  if (!apiPromise) {
    apiPromise = new Promise((resolve, reject) => {
      const previous = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => { previous?.(); resolve(); };
      const script = document.createElement('script');
      script.src = 'https://www.youtube.com/iframe_api';
      script.onerror = () => { apiPromise = null; reject(new Error('YouTube player failed to load')); };
      document.head.appendChild(script);
    });
  }
  return apiPromise;
}
