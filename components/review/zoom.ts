export const ZOOM_LEVELS = [50, 75, 100, 125, 150, 175, 200, 250, 300, 400];
export const FIT = ZOOM_LEVELS.indexOf(100);

export type ZoomBox = { w: number; h: number; scale: number };
export type Pan = { x: number; y: number };

/** Pan is a fraction of the picture, so a resize keeps the same point centred. */
export function zoomBox(width: number, height: number, ratio: number | undefined, level: number, pan: Pan) {
  const scale = ZOOM_LEVELS[level] / 100;
  const w = Math.floor(ratio ? Math.min(width, height * ratio) : width);
  const h = Math.floor(ratio ? Math.min(height, width / ratio) : height);
  const limit = (value: number, picture: number, available: number) => {
    const max = Math.max(0, (picture * scale - available) / 2);
    if (max === 0) return 0;
    return Math.max(-max, Math.min(max, value * picture * scale));
  };
  return { w, h, scale, left: limit(pan.x, w, width), top: limit(pan.y, h, height) };
}

/** Keep the ink sharp at high zoom without allocating a full 4× backing store on a large display. */
export function inkResolution({ w, h, scale }: ZoomBox, pixelRatio: number) {
  return Math.min(pixelRatio * Math.max(1, scale), 4096 / Math.max(1, w, h));
}
