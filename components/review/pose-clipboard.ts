/** Use the normal paste event, so the browser never needs permission to read the clipboard. */
export function pastedPose(event: ClipboardEvent) {
  if (event.defaultPrevented || !event.clipboardData) return null;
  if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable]')) return null;
  return Array.from(event.clipboardData.files).find(file => file.type.startsWith('image/')) ?? null;
}

function poseSource() {
  const area = document.querySelector('.source-monitor')
    ?? document.querySelector('.ref-card:hover, .ref-list-item:hover, .stage .viewport:hover')
    ?? document.querySelector('.ref-card:focus-within, .ref-list-item:focus-within, .stage .viewport:focus-within')
    ?? document.querySelector('.stage .viewport');
  const scrub = area?.querySelector<HTMLCanvasElement>('.scrub-frame');
  if (scrub?.style.visibility === 'visible') return scrub;
  return area?.querySelector<HTMLImageElement | HTMLVideoElement>('img, video');
}

/** Capture the displayed media at native resolution without the controls, zoom or ink layer. */
export async function copyPose() {
  const source = poseSource();
  if (!source) throw new Error('영상이나 포즈 이미지 위에서 복사해 주세요. 유튜브는 화면 캡처를 이용해 주세요.');
  if (!navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
    throw new Error('이미지 복사는 HTTPS에서 지원됩니다. 화면을 캡처한 뒤 붙여넣을 수도 있어요.');
  }
  const canvas = document.createElement('canvas');
  if (source instanceof HTMLVideoElement) {
    if (source.readyState < 2 || source.seeking) throw new Error('프레임을 불러온 뒤 다시 복사해 주세요.');
    canvas.width = source.videoWidth;
    canvas.height = source.videoHeight;
  } else if (source instanceof HTMLImageElement) {
    canvas.width = source.naturalWidth;
    canvas.height = source.naturalHeight;
  } else {
    canvas.width = source.width;
    canvas.height = source.height;
  }
  const ctx = canvas.getContext('2d');
  if (!ctx || !canvas.width || !canvas.height) throw new Error('이미지를 불러온 뒤 다시 복사해 주세요.');
  ctx.drawImage(source, 0, 0);
  const png = new Promise<Blob>((resolve, reject) => canvas.toBlob(blob =>
    blob ? resolve(blob) : reject(new Error('포즈 이미지를 만들지 못했습니다.')), 'image/png'));
  // Start the write within the keyboard gesture, including in browsers with short-lived activation.
  await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
}
