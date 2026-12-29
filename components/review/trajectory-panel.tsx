'use client';

import { useRef, useState } from 'react';
import { FPS, type Trajectory, type View } from '@/lib/types';
import { Modal } from '../ui';
import * as I from '../icons';
import { PATH_COLORS, parseMaxExport, type MaxExport, type PathRange } from './trajectory';

export type TrajectoryEdit = { id: string; points: [number, number, number][] };

type Props = {
  view: View;
  layers: Trajectory[];
  canEdit: boolean;
  hidden: Set<string>;
  onToggle: (name: string) => void;
  range: PathRange;
  onRange: (range: PathRange) => void;
  ghostAvailable: boolean;
  ghost: boolean;
  onGhost: (value: boolean) => void;
  edit: TrajectoryEdit | null;
  advance: number;
  onAdvance: (value: number) => void;
  frame: number;
  onStartEdit: (layer: Trajectory) => void;
  onCancelEdit: () => void;
  onSaveEdit: () => void;
  onDeleteKey: () => void;
  onCreate: (name: string) => void;
  onImport: () => void;
  onUpdate: (layer: Trajectory, patch: { name?: string; color?: string }) => void;
  onDelete: (layer: Trajectory) => void;
  saving: boolean;
};

export function TrajectoryPanel({ view, layers, canEdit, hidden, onToggle, range, onRange, ghostAvailable, ghost, onGhost, edit, advance, onAdvance, frame,
  onStartEdit, onCancelEdit, onSaveEdit, onDeleteKey, onCreate, onImport, onUpdate, onDelete, saving }: Props) {
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState('');
  const editing = edit ? layers.find((layer) => layer.id === edit.id) : undefined;
  const hasKeyHere = !!edit?.points.some((point) => point[0] === frame);

  return <>
    <div className="side-scroll">
      <div className="side-section" style={{ display: 'grid', gap: 10 }}>
        <div className="row"><h4 style={{ margin: 0 }}>궤적 레이어 · {view.name}</h4></div>
        <div className="row">
          <span className="hint" style={{ whiteSpace: 'nowrap' }}>표시 범위</span>
          <select className="select sm" value={String(range)} onChange={(event) => onRange(event.target.value === 'all' ? 'all' : Number(event.target.value))}>
            <option value="all">전체 경로</option>
            <option value="5">현재 프레임 앞뒤 5f</option>
            <option value="10">현재 프레임 앞뒤 10f</option>
            <option value="20">현재 프레임 앞뒤 20f</option>
          </select>
        </div>
        {ghostAvailable && <label className="row" style={{ fontSize: 12.5, color: 'var(--text-2)' }}>
          <input type="checkbox" checked={ghost} onChange={(event) => onGhost(event.target.checked)} />비교 버전의 같은 이름 궤적을 점선으로 겹쳐 보기
        </label>}
        {canEdit && !edit && <div className="row">
          <button className="btn sm" onClick={onImport}><I.Upload size={13} />맥스에서 가져오기</button>
          <button className="btn sm" onClick={() => { setNaming(true); setName(`궤적 ${layers.length + 1}`); }}><I.Pen size={13} />직접 찍기</button>
        </div>}
        {naming && <div className="row">
          <input className="input sm" autoFocus value={name} placeholder="예: 오른손" onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Enter' && name.trim()) { onCreate(name.trim()); setNaming(false); } if (event.key === 'Escape') setNaming(false); }} />
          <button className="btn primary sm" disabled={!name.trim()} onClick={() => { onCreate(name.trim()); setNaming(false); }}>만들기</button>
        </div>}
      </div>
      {editing && edit && <div className="side-section" style={{ display: 'grid', gap: 8, background: 'var(--accent-soft)' }}>
        <b style={{ fontSize: 13 }}>'{editing.name}' 찍는 중 · 점 {edit.points.length}개</b>
        <span className="hint" style={{ color: 'var(--text-2)' }}>영상에서 따라갈 부위를 클릭하면 현재 프레임({frame}f)에 점이 찍히고 다음 프레임으로 넘어갑니다. 사이 프레임은 곡선으로 자동 연결됩니다. 이미 찍은 프레임을 다시 클릭하면 위치를 고칩니다.</span>
        <div className="row">
          <span className="hint" style={{ whiteSpace: 'nowrap' }}>클릭 후 이동</span>
          <select className="select sm" value={advance} onChange={(event) => onAdvance(Number(event.target.value))}>
            {[0, 1, 2, 3, 4, 6, 8].map((n) => <option key={n} value={n}>{n === 0 ? '이동 안 함' : `${n}프레임`}</option>)}
          </select>
        </div>
        <div className="row">
          <button className="btn sm" disabled={!hasKeyHere} onClick={onDeleteKey}><I.Trash size={12} />{frame}f 점 지우기 <span className="kbd">Del</span></button>
        </div>
      </div>}
      <div className="side-section">
        {layers.length === 0 && <div className="empty" style={{ padding: '24px 8px' }}>
          <h3>궤적이 없습니다</h3>
          <span>맥스에서 내보낸 궤적을 올리거나, 영상 위를 클릭해서 직접 만들 수 있습니다.</span>
        </div>}
        {layers.map((layer) => {
          const visible = !hidden.has(layer.name);
          const isEditing = edit?.id === layer.id;
          const first = layer.points[0]?.[0];
          const last = layer.points.at(-1)?.[0];
          return <div key={layer.id} className="ref-list-item" style={{ opacity: visible || isEditing ? 1 : 0.5, background: isEditing ? 'var(--panel-2)' : undefined }}>
            <button className="btn ghost icon sm" onClick={() => onToggle(layer.name)} title={visible ? '숨기기' : '보이기'} aria-pressed={visible}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">{visible
                ? <><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" /><circle cx="12" cy="12" r="3" /></>
                : <><path d="M17.9 17.9A10 10 0 0 1 12 20c-7 0-11-8-11-8a18 18 0 0 1 5.1-5.9M9.9 4.2A9 9 0 0 1 12 4c7 0 11 8 11 8a18 18 0 0 1-2.2 3.2M1 1l22 22" /></>}</svg>
            </button>
            <label style={{ width: 16, height: 16, borderRadius: 4, background: layer.color, cursor: canEdit ? 'pointer' : 'default', position: 'relative', flex: 'none' }} title="색 바꾸기">
              {canEdit && <input type="color" value={layer.color} onChange={(event) => onUpdate(layer, { color: event.target.value })} style={{ opacity: 0, position: 'absolute', inset: 0, width: '100%', height: '100%', cursor: 'pointer' }} />}
            </label>
            <div style={{ minWidth: 0, flex: 1 }}>
              <div style={{ fontSize: 13, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{layer.name}</div>
              <div className="hint">{layer.source === 'max' ? '맥스' : '직접'} · {first === undefined ? '점 없음' : `${first}–${last}f`}</div>
            </div>
            {canEdit && !edit && <>
              <button className="btn ghost icon sm" title="점 찍기·고치기" onClick={() => onStartEdit(layer)}><I.Pen size={13} /></button>
              <button className="btn ghost icon sm" title="이름 바꾸기" onClick={() => { const value = prompt('궤적 이름', layer.name); if (value?.trim()) onUpdate(layer, { name: value.trim() }); }}>Aa</button>
              <button className="btn ghost icon sm quiet-danger" title="삭제" onClick={() => { if (confirm(`'${layer.name}' 궤적을 삭제할까요?`)) onDelete(layer); }}><I.Trash size={13} /></button>
            </>}
          </div>;
        })}
      </div>
    </div>
    {edit && <div className="composer">
      <div className="row"><button className="btn" onClick={onCancelEdit}>취소</button><span className="spacer" /><button className="btn primary" disabled={saving} onClick={onSaveEdit}>{saving ? '저장 중…' : '궤적 저장'}</button></div>
    </div>}
  </>;
}

export function MaxImportDialog({ view, onClose, onImport }: {
  view: View; onClose: () => void;
  onImport: (layers: { name: string; color: string; source: 'max'; points: [number, number, number][] }[]) => Promise<boolean>;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [data, setData] = useState<MaxExport | null>(null);
  const [error, setError] = useState('');
  const [shift, setShift] = useState('0');
  const [chosen, setChosen] = useState<Set<number>>(new Set());
  const [busy, setBusy] = useState(false);

  async function pick(file: File) {
    setError('');
    try {
      const parsed = parseMaxExport(await file.text());
      setData(parsed);
      setShift(String(parsed.start ?? 0));
      setChosen(new Set(parsed.layers.map((_, index) => index)));
    } catch (cause) { setError((cause as Error).message); setData(null); }
  }

  const aspectMismatch = data?.width && data?.height && Math.abs(data.width / data.height - view.width / view.height) > 0.01;
  const fpsMismatch = data?.fps && Math.abs(data.fps - FPS) > 0.01;
  const offset = Number(shift) || 0;
  const startOnVideo = data ? data.start - offset : 0;
  const endOnVideo = data ? data.end - offset : 0;

  async function submit() {
    if (!data) return;
    setBusy(true);
    const layers = data.layers.map((layer, index) => ({ layer, index })).filter(({ index }) => chosen.has(index)).map(({ layer, index }) => ({
      name: layer.name, color: PATH_COLORS[index % PATH_COLORS.length], source: 'max' as const,
      points: layer.points.map(([f, x, y]) => [f - offset, x, y] as [number, number, number]).filter(([f]) => f >= 0),
    }));
    const ok = await onImport(layers);
    setBusy(false);
    if (ok) onClose();
  }

  return <Modal title="맥스 궤적 가져오기" onClose={onClose} wide
    footer={<><a className="btn ghost" href="/tools/frame-review-trajectory.ms" download><I.External size={13} />맥스 스크립트 받기</a><span className="spacer" />
      <button className="btn" onClick={onClose}>취소</button>
      <button className="btn primary" disabled={!data || chosen.size === 0 || busy} onClick={() => void submit()}>{chosen.size > 1 ? `궤적 ${chosen.size}개 ` : ''}가져오기</button></>}>
    <div className="hint" style={{ display: 'grid', gap: 4, color: 'var(--text-2)' }}>
      <span>1. <a href="/tools/frame-review-trajectory.ms" download style={{ color: 'var(--accent)' }}>맥스 스크립트</a>를 받아 맥스에서 렌더 카메라 뷰를 켜고, 따라갈 오브젝트·본을 선택한 뒤 실행하세요 (Scripting › Run Script).</span>
      <span>2. 저장된 JSON 파일을 아래에 올리면 지금 보고 있는 <b>{view.name}</b> 시점에 레이어로 추가됩니다.</span>
    </div>
    <input ref={input} type="file" accept=".json,application/json" hidden onChange={(event) => { const file = event.target.files?.[0]; if (file) void pick(file); }} />
    {!data ? <div className="dropzone" onClick={() => input.current?.click()} onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => { event.preventDefault(); const file = event.dataTransfer.files[0]; if (file) void pick(file); }}>
      <I.Upload size={22} /><b>궤적 JSON 파일을 끌어다 놓거나 클릭해서 선택</b>
    </div> : <>
      <div className="upload-preview" style={{ gridTemplateColumns: '1fr' }}>
        <div className="row" style={{ flexWrap: 'wrap', gap: 14, fontSize: 13 }}>
          <span>카메라 <b>{data.camera ?? '-'}</b></span>
          <span>해상도 <b className="mono">{data.width ?? '?'}×{data.height ?? '?'}</b></span>
          <span>맥스 프레임 <b className="mono">{data.start}–{data.end}</b></span>
          <span><b className="mono">{data.fps ?? '?'}</b>fps</span>
          <button className="btn sm" onClick={() => input.current?.click()}>다른 파일</button>
        </div>
      </div>
      {aspectMismatch && <div className="error-text" style={{ color: 'var(--warn)' }}>렌더 해상도 비율({data.width}×{data.height})이 영상({view.width}×{view.height})과 다릅니다. 위치가 어긋날 수 있어요.</div>}
      {fpsMismatch && <div className="error-text" style={{ color: 'var(--warn)' }}>맥스 프레임 속도가 {data.fps}fps입니다. 영상은 30fps 기준이라 타이밍이 어긋날 수 있어요.</div>}
      <label className="row" style={{ fontSize: 13 }}>
        맥스 프레임 <input className="input sm mono" style={{ width: 80 }} type="number" value={shift} onChange={(event) => setShift(event.target.value)} /> 을 영상 0f로 맞춤
        <span className="hint">→ 영상 {startOnVideo}–{endOnVideo}f</span>
      </label>
      <div className="check-list">
        {data.layers.map((layer, index) => <label key={index}>
          <input type="checkbox" checked={chosen.has(index)} onChange={(event) => setChosen((set) => { const next = new Set(set); if (event.target.checked) next.add(index); else next.delete(index); return next; })} />
          <span style={{ width: 10, height: 10, borderRadius: 3, background: PATH_COLORS[index % PATH_COLORS.length] }} />
          {layer.name}<span className="path">{layer.points.length}프레임</span>
        </label>)}
      </div>
    </>}
    {error && <div className="error-text">{error}</div>}
  </Modal>;
}
