'use client';

import { useEffect, useRef, useState } from 'react';
import { FPS, MAX_FRAMES } from '@/lib/types';
import { formatDuration, upload } from '../api';
import { Modal } from '../ui';
import { Upload } from '../icons';

export type VideoInfo = { frameCount: number; width: number; height: number; thumb: Blob | null };

/** Read frame count, size and a poster thumbnail from a local MP4 before uploading it. */
export function readVideoFile(file: File): Promise<VideoInfo> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const video = document.createElement('video');
    video.muted = true;
    video.preload = 'auto';
    video.src = url;
    const cleanup = () => URL.revokeObjectURL(url);
    video.onerror = () => { cleanup(); reject(new Error('브라우저에서 재생할 수 없는 영상입니다. H.264 MP4로 내보내 주세요.')); };
    video.onloadedmetadata = () => {
      const frameCount = Math.round(video.duration * FPS);
      if (!Number.isFinite(frameCount) || frameCount < 1) { cleanup(); reject(new Error('영상 길이를 확인할 수 없습니다.')); return; }
      if (frameCount > MAX_FRAMES) { cleanup(); reject(new Error(`최대 ${MAX_FRAMES / FPS}초까지 올릴 수 있습니다. (${formatDuration(frameCount)})`)); return; }
      video.currentTime = Math.min(video.duration / 2, 1);
      video.onseeked = () => {
        const canvas = document.createElement('canvas');
        const scale = Math.min(1, 480 / video.videoWidth);
        canvas.width = Math.round(video.videoWidth * scale);
        canvas.height = Math.round(video.videoHeight * scale);
        canvas.getContext('2d')!.drawImage(video, 0, 0, canvas.width, canvas.height);
        canvas.toBlob((blob) => { cleanup(); resolve({ frameCount, width: video.videoWidth, height: video.videoHeight, thumb: blob }); }, 'image/jpeg', 0.82);
      };
    };
  });
}

function VideoPicker({ file, info, error, onPick }: { file: File | null; info: VideoInfo | null; error: string; onPick: (file: File) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [preview, setPreview] = useState<string | null>(null);
  useEffect(() => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return <>
    <input ref={input} type="file" accept="video/mp4,.mp4" hidden onChange={(event) => { const chosen = event.target.files?.[0]; if (chosen) onPick(chosen); }} />
    {file && preview ? <div className="upload-preview">
      <video src={preview} muted />
      <div style={{ display: 'grid', gap: 4, minWidth: 0 }}>
        <b style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{file.name}</b>
        {info && <span className="hint mono">{info.frameCount}프레임 · {formatDuration(info.frameCount)} · {info.width}×{info.height}</span>}
        <div><button className="btn sm" onClick={() => input.current?.click()}>다른 파일</button></div>
      </div>
    </div> : <div className={`dropzone${over ? ' over' : ''}`} onClick={() => input.current?.click()}
      onDragOver={(event) => { event.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
      onDrop={(event) => { event.preventDefault(); setOver(false); const chosen = event.dataTransfer.files[0]; if (chosen) onPick(chosen); }}>
      <Upload size={22} />
      <b>MP4 파일을 끌어다 놓거나 클릭해서 선택</b>
      <span className="hint">30fps H.264 MP4 · 최대 1분</span>
    </div>}
    {error && <div className="error-text">{error}</div>}
  </>;
}

function useVideoFile() {
  const [file, setFile] = useState<File | null>(null);
  const [info, setInfo] = useState<VideoInfo | null>(null);
  const [error, setError] = useState('');
  async function pick(chosen: File) {
    setError(''); setInfo(null); setFile(chosen);
    try { setInfo(await readVideoFile(chosen)); } catch (cause) { setError((cause as Error).message); setFile(null); }
  }
  function form() {
    const data = new FormData();
    data.set('file', file!);
    data.set('frameCount', String(info!.frameCount));
    data.set('width', String(info!.width));
    data.set('height', String(info!.height));
    if (info!.thumb) data.set('thumb', info!.thumb, 'thumb.jpg');
    return data;
  }
  return { file, info, error, setError, pick, form };
}

export function NewVersionDialog({ workId, nextNumber, onClose, onDone }: { workId: string; nextNumber: number; onClose: () => void; onDone: (versionId: string) => void }) {
  const video = useVideoFile();
  const [progress, setProgress] = useState<number | null>(null);
  async function submit() {
    if (!video.file || !video.info) return;
    setProgress(0);
    try {
      const result = await upload<{ id: string }>(`/api/works/${workId}/versions`, video.form(), setProgress);
      onDone(result.id);
    } catch (cause) { video.setError((cause as Error).message); setProgress(null); }
  }
  return <Modal title={`V${nextNumber} 올리기`} onClose={onClose}
    footer={<><button className="btn" onClick={onClose}>취소</button><button className="btn primary" disabled={!video.info || progress !== null} onClick={() => void submit()}>{progress !== null ? `올리는 중 ${Math.round(progress * 100)}%` : '올리기'}</button></>}>
    <VideoPicker file={video.file} info={video.info} error={video.error} onPick={video.pick} />
    {progress !== null && <div className="progress"><div style={{ width: `${progress * 100}%` }} /></div>}
    <p className="hint" style={{ margin: 0 }}>올린 버전은 <b>초안</b>으로 시작합니다. {nextNumber > 1 ? '이전 버전의 동작 구간을 불러오니 경계와 이름을 맞추고 수정 메모를 쓴 뒤' : '동작 구간을 지정한 뒤'} <b>리뷰에 공개</b>하세요.</p>
  </Modal>;
}

export function AddViewDialog({ versionId, versionNumber, onClose, onDone }: { versionId: string; versionNumber: number; onClose: () => void; onDone: (viewId: string) => void }) {
  const video = useVideoFile();
  const [name, setName] = useState('측면');
  const [offset, setOffset] = useState('0');
  const [progress, setProgress] = useState<number | null>(null);
  async function submit() {
    if (!video.file || !video.info) return;
    const data = video.form();
    data.set('name', name);
    data.set('offset', offset || '0');
    setProgress(0);
    try {
      const result = await upload<{ id: string }>(`/api/versions/${versionId}/views`, data, setProgress);
      onDone(result.id);
    } catch (cause) { video.setError((cause as Error).message); setProgress(null); }
  }
  return <Modal title={`V${versionNumber}에 카메라 시점 추가`} onClose={onClose}
    footer={<><button className="btn" onClick={onClose}>취소</button><button className="btn primary" disabled={!video.info || !name.trim() || progress !== null} onClick={() => void submit()}>{progress !== null ? `올리는 중 ${Math.round(progress * 100)}%` : '추가'}</button></>}>
    <div className="row" style={{ alignItems: 'flex-end' }}>
      <label className="field" style={{ flex: 1 }}><span>시점 이름</span><input className="input" value={name} onChange={(event) => setName(event.target.value)} placeholder="측면, 후면…" /></label>
      <label className="field" style={{ width: 150 }}><span>시작 프레임</span><input className="input mono" type="number" min={0} value={offset} onChange={(event) => setOffset(event.target.value)} /></label>
    </div>
    <span className="hint">같은 타임라인에서 내보낸 파일이면 0으로 두세요. 기본 시점보다 늦게 시작하는 파일은 기본 타임라인에서 시작하는 프레임을 입력합니다.</span>
    <VideoPicker file={video.file} info={video.info} error={video.error} onPick={video.pick} />
    {progress !== null && <div className="progress"><div style={{ width: `${progress * 100}%` }} /></div>}
  </Modal>;
}
