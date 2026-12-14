'use client';

import { useEffect, useRef, useState } from 'react';
import { FPS, MAX_FRAMES } from '@/lib/types';
import { formatDuration, upload } from '../api';
import { Modal } from '../ui';
import { Camera, Upload, X } from '../icons';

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

function VideoPicker({ file, info, error, onPick, multiple = false }: { file: File | null; info: VideoInfo | null; error: string; onPick: (files: File[]) => void; multiple?: boolean }) {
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
    <input ref={input} type="file" accept="video/mp4,.mp4" hidden multiple={multiple} onChange={(event) => { const chosen = [...(event.target.files ?? [])]; event.target.value = ''; if (chosen.length) onPick(chosen); }} />
    {file && preview ? <div className="upload-preview">
      <video src={preview} muted />
      <div style={{ display: 'grid', gap: 4, minWidth: 0 }}>
        <b style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{file.name}</b>
        {info && <span className="hint mono">{info.frameCount}프레임 · {formatDuration(info.frameCount)} · {info.width}×{info.height}</span>}
        <div><button className="btn sm" onClick={() => input.current?.click()}>다른 파일</button></div>
      </div>
    </div> : <div className={`dropzone${over ? ' over' : ''}`} onClick={() => input.current?.click()}
      onDragOver={(event) => { event.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)}
      onDrop={(event) => { event.preventDefault(); setOver(false); const chosen = [...event.dataTransfer.files]; if (chosen.length) onPick(chosen); }}>
      <Upload size={22} />
      <b>MP4 파일을 끌어다 놓거나 클릭해서 선택</b>
      <span className="hint">{multiple ? '여러 파일을 고르면 첫 파일이 기본 시점, 나머지는 카메라 시점이 됩니다 · ' : ''}30fps H.264 MP4 · 최대 1분</span>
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
    return videoForm(file!, info!);
  }
  return { file, info, error, setError, pick, form };
}

function videoForm(file: File, info: VideoInfo) {
  const data = new FormData();
  data.set('file', file);
  data.set('frameCount', String(info.frameCount));
  data.set('width', String(info.width));
  data.set('height', String(info.height));
  if (info.thumb) data.set('thumb', info.thumb, 'thumb.jpg');
  return data;
}

// Words are matched as whole tokens of the file name (split on _ - . space and camelCase), so "side_L" and "camLeft" both count.
const VIEW_WORDS: [RegExp, string][] = [
  [/^(left|lt|l|lside|sidel|leftside|sideleft)$|좌측|왼쪽/i, '좌측'],
  [/^(right|rt|r|rside|sider|rightside|sideright)$|우측|오른쪽/i, '우측'],
  [/^(side)$|측면|옆/i, '측면'],
  [/^(back|rear)$|후면|뒤/i, '후면'],
  [/^(front)$|정면|앞/i, '정면'],
  [/^(top)$|위|탑/i, '위'],
  [/^(persp|perspective)$|퍼스/i, '퍼스'],
];

const tokens = (base: string) => base.replace(/([a-z])([A-Z])/g, '$1 $2').split(/[\s_.\-()[\]]+/).filter(Boolean);

const stem = (file: File) => file.name.replace(/\.[^.]+$/, '');

/** Guess a view name from the file name: known words (side, back…) first, then the previous version's names, then the bare file name. */
export function guessViewName(file: File, taken: string[], suggestions: string[], others: File[]) {
  const base = stem(file);
  for (const [pattern, name] of VIEW_WORDS) if (tokens(base).some((token) => pattern.test(token)) && !taken.includes(name)) return name;
  const unused = suggestions.find((name) => !taken.includes(name));
  if (unused) return unused;
  // Drop the part every chosen file shares (e.g. "shot010_") so only the camera part remains.
  let prefix = others.length ? stem(others[0]) : '';
  for (const other of others) while (prefix && !stem(other).startsWith(prefix)) prefix = prefix.slice(0, -1);
  const trimmed = base.slice(prefix.length).replace(/^[\s_.-]+/, '');
  return (trimmed || base).slice(0, 40);
}

const localDate = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

type ExtraView = { key: number; file: File; info: VideoInfo | null; error: string; name: string; offset: string };

export function NewVersionDialog({ workId, nextNumber, previousViews = [], onClose, onDone }: {
  workId: string; nextNumber: number; previousViews?: { name: string; offset: number }[];
  onClose: () => void; onDone: (versionId: string, failed: string[]) => void;
}) {
  const video = useVideoFile();
  const [mainName, setMainName] = useState('기본 시점');
  const today = localDate(new Date());
  const [workDate, setWorkDate] = useState(today);
  const [extras, setExtras] = useState<ExtraView[]>([]);
  const [progress, setProgress] = useState<number | null>(null);
  const [step, setStep] = useState('');
  const nextKey = useRef(1);
  const addInput = useRef<HTMLInputElement>(null);

  function addExtras(files: File[], all: File[]) {
    setExtras((current) => {
      const taken = current.map((item) => item.name);
      const added = files.map((file) => {
        const name = guessViewName(file, taken, previousViews.map((item) => item.name), all);
        taken.push(name);
        const offset = previousViews.find((item) => item.name === name)?.offset ?? 0;
        return { key: nextKey.current++, file, info: null, error: '', name, offset: String(offset) };
      });
      for (const item of added) {
        readVideoFile(item.file)
          .then((info) => setExtras((list) => list.map((row) => row.key === item.key ? { ...row, info } : row)))
          .catch((cause) => setExtras((list) => list.map((row) => row.key === item.key ? { ...row, error: (cause as Error).message } : row)));
      }
      return [...current, ...added];
    });
  }

  function pickMain(files: File[]) {
    const [first, ...rest] = files;
    void video.pick(first);
    if (rest.length) addExtras(rest, files);
  }

  function update(key: number, patch: Partial<ExtraView>) {
    setExtras((list) => list.map((row) => row.key === key ? { ...row, ...patch } : row));
  }

  /** Swap an extra view with the main one, so the right camera becomes the version's default. */
  function makeMain(row: ExtraView) {
    if (!row.info) return;
    const oldFile = video.file;
    const oldInfo = video.info;
    const oldName = mainName;
    void video.pick(row.file);
    setMainName(row.name);
    setExtras((list) => oldFile && oldInfo
      ? list.map((item) => item.key === row.key ? { ...item, file: oldFile, info: oldInfo, error: '', name: oldName, offset: '0' } : item)
      : list.filter((item) => item.key !== row.key));
  }

  const extrasReady = extras.every((row) => row.info && !row.error && row.name.trim());
  const names = [mainName.trim(), ...extras.map((row) => row.name.trim())];
  const duplicate = names.find((name, index) => name && names.indexOf(name) !== index);

  async function submit() {
    if (!video.file || !video.info || !extrasReady || duplicate) return;
    const files = [video.file.size, ...extras.map((row) => row.file.size)];
    const total = files.reduce((sum, size) => sum + size, 0) || 1;
    let done = 0;
    const track = (size: number) => (ratio: number) => setProgress((done + ratio * size) / total);
    setProgress(0);
    let versionId: string;
    try {
      setStep(extras.length ? `${mainName.trim() || '기본 시점'} 올리는 중` : '');
      const data = video.form();
      data.set('viewName', mainName.trim() || '기본 시점');
      if (workDate && workDate !== today) data.set('workDate', workDate);
      versionId = (await upload<{ id: string }>(`/api/works/${workId}/versions`, data, track(files[0]))).id;
      done += files[0];
    } catch (cause) { video.setError((cause as Error).message); setProgress(null); setStep(''); return; }
    const failed: string[] = [];
    for (const [index, row] of extras.entries()) {
      setStep(`${row.name.trim()} 올리는 중 (${index + 2}/${extras.length + 1})`);
      const data = videoForm(row.file, row.info!);
      data.set('name', row.name.trim());
      data.set('offset', row.offset || '0');
      try { await upload(`/api/versions/${versionId}/views`, data, track(files[index + 1])); }
      catch { failed.push(row.name.trim()); }
      done += files[index + 1];
    }
    onDone(versionId, failed);
  }

  const busy = progress !== null;
  return <Modal title={`V${nextNumber} 올리기`} onClose={onClose}
    footer={<><button className="btn" onClick={onClose} disabled={busy}>취소</button><button className="btn primary" disabled={!video.info || !extrasReady || !!duplicate || busy} onClick={() => void submit()}>{busy ? `올리는 중 ${Math.round((progress ?? 0) * 100)}%` : extras.length ? `${extras.length + 1}개 시점 올리기` : '올리기'}</button></>}>
    <VideoPicker file={video.file} info={video.info} error={video.error} onPick={pickMain} multiple />
    {video.file && <>
      <label className="field" style={{ width: 180 }}><span>작업 날짜</span>
        <input className="input mono" type="date" value={workDate} max="9999-12-31" disabled={busy} onChange={(event) => setWorkDate(event.target.value)} /></label>
      <input ref={addInput} type="file" accept="video/mp4,.mp4" hidden multiple onChange={(event) => { const chosen = [...(event.target.files ?? [])]; event.target.value = ''; if (chosen.length) addExtras(chosen, [video.file!, ...chosen]); }} />
      <div className="view-rows">
        <div className="view-row-head"><span>시점 이름</span><span>시작 프레임</span><span>파일</span><span /></div>
        <div className="view-row">
          <input className="input" value={mainName} maxLength={40} disabled={busy} onChange={(event) => setMainName(event.target.value)} aria-label="기본 시점 이름" />
          <span className="hint mono" style={{ paddingLeft: 10 }}>0 (기준)</span>
          <span className="hint view-file">기본 시점 · {video.file.name}</span>
          <span />
        </div>
        {extras.map((row) => <div className="view-row" key={row.key}>
          <input className="input" value={row.name} maxLength={40} disabled={busy} placeholder="측면, 후면…" onChange={(event) => update(row.key, { name: event.target.value })} aria-label="시점 이름" />
          <input className="input mono" type="number" min={0} max={1800} value={row.offset} disabled={busy} onChange={(event) => update(row.key, { offset: event.target.value })} aria-label="시작 프레임" />
          <span className={`hint view-file${row.error ? ' error-text' : ''}`} title={row.file.name}>
            {row.error || (row.info ? `${row.info.frameCount}f · ${row.file.name}` : `확인 중… ${row.file.name}`)}
          </span>
          <span className="row" style={{ gap: 4 }}>
            <button className="btn sm" disabled={busy || !row.info} title="이 영상을 기본 시점으로" onClick={() => makeMain(row)}>기본으로</button>
            <button className="btn sm icon" disabled={busy} title="빼기" aria-label="빼기" onClick={() => setExtras((list) => list.filter((item) => item.key !== row.key))}><X size={13} /></button>
          </span>
        </div>)}
        <div><button className="btn sm" disabled={busy} onClick={() => addInput.current?.click()}><Camera size={13} />카메라 시점 영상 추가</button></div>
      </div>
      {duplicate && <div className="error-text">시점 이름 “{duplicate}”이 겹칩니다.</div>}
      {extras.length > 0 && <span className="hint">같은 타임라인에서 내보낸 파일이면 시작 프레임은 0으로 두세요.</span>}
    </>}
    {busy && <div className="progress"><div style={{ width: `${(progress ?? 0) * 100}%` }} /></div>}
    {busy && step && <span className="hint">{step}</span>}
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
    <VideoPicker file={video.file} info={video.info} error={video.error} onPick={(files) => void video.pick(files[0])} />
    {progress !== null && <div className="progress"><div style={{ width: `${progress * 100}%` }} /></div>}
  </Modal>;
}
