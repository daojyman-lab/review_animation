// One worker per active camera. Only the small preview comes back to the UI.
type Preview = { width: number; height: number } | { frame: VideoFrame; index: number };
let canvas: OffscreenCanvas;
let context: OffscreenCanvasRenderingContext2D;

self.onmessage = ({ data }: MessageEvent<Preview>) => {
  if ('width' in data) {
    canvas = new OffscreenCanvas(data.width, data.height);
    context = canvas.getContext('2d', { alpha: false })!;
    return;
  }
  const { frame, index } = data;
  try {
    context.drawImage(frame, 0, 0, canvas.width, canvas.height);
    const image = canvas.transferToImageBitmap();
    self.postMessage({ index, image }, { transfer: [image] });
  } finally {
    frame.close();
  }
};

export {};
