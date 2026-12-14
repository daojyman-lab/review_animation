'use client';

import { useState } from 'react';
import { SEGMENT_COLORS, type Segment, type Version } from '@/lib/types';
import { Plus, Scissors, Trash } from '../icons';
import { type CopyMode, mergeWithNext, rangeLabel, SEGMENT_NAME_PRESETS, segmentForMotion, uniqueSegmentName } from './logic';

type Props = {
  version: Version;
  previous: Version | undefined;
  segments: Segment[];
  editing: boolean;
  canEdit: boolean;
  selectedMotion: string | null;
  onSelect: (segment: Segment) => void;
  onChange: (segments: Segment[]) => void;
  onStartEdit: () => void;
  onSplit: () => void;
  onAdd: () => void;
  onSave: () => void;
  onCancel: () => void;
  saving: boolean;
  frameCount: number;
  /** Other versions of this work, to copy segments from. */
  versions: Version[];
  onCopy: (sourceId: string, mode: CopyMode) => void;
};

export function SegmentsPanel({ version, previous, segments, editing, canEdit, selectedMotion, onSelect, onChange, onStartEdit, onSplit, onAdd, onSave, onCancel, saving, frameCount, versions, onCopy }: Props) {
  const sources = versions.filter((item) => item.id !== version.id && item.segments.length > 0);
  const [copyOpen, setCopyOpen] = useState(false);
  const [sourceId, setSourceId] = useState('');
  const [mode, setMode] = useState<CopyMode>('replace');
  const source = sources.find((item) => item.id === sourceId) ?? (previous && sources.find((item) => item.id === previous.id)) ?? sources[0];
  const update = (index: number, patch: Partial<Segment>) => onChange(segments.map((segment, i) => i === index ? { ...segment, ...patch } : segment));
  const covered = segments.reduce((sum, segment) => sum + segment.end - segment.start + 1, 0);

  return <>
    <div className="side-scroll">
      <div className="side-section">
        <div className="row" style={{ marginBottom: 10 }}>
          <h4 style={{ margin: 0 }}>V{version.number} 동작 구간</h4>
          <span className="spacer" />
          {canEdit && sources.length > 0 && <button className="btn ghost sm" aria-pressed={copyOpen} onClick={() => setCopyOpen(!copyOpen)}
            title="다른 버전의 구간을 이 버전으로 복사합니다">다른 버전에서 복사</button>}
          {canEdit && !editing && <button className="btn sm" onClick={onStartEdit}>구간 편집</button>}
        </div>
        {canEdit && copyOpen && source && <div className="seg-copy">
          <div className="row" style={{ flexWrap: 'wrap' }}>
            <select className="select sm" style={{ width: 'auto' }} value={source.id} onChange={(event) => setSourceId(event.target.value)} aria-label="복사할 원본 버전">
              {sources.map((item) => <option key={item.id} value={item.id}>V{item.number} 구간 {item.segments.length}개</option>)}
            </select>
            <span className="muted">→ V{version.number}</span>
          </div>
          <div className="row" style={{ flexWrap: 'wrap' }}>
            <button className="chip" aria-pressed={mode === 'replace'} onClick={() => setMode('replace')}>덮어쓰기</button>
            <button className="chip" aria-pressed={mode === 'merge'} onClick={() => setMode('merge')}>빈 곳에 합치기</button>
          </div>
          <p className="hint" style={{ margin: 0 }}>{mode === 'replace'
            ? `V${version.number}의 구간을 V${source.number} 구간으로 바꿉니다.`
            : `V${version.number} 구간은 그대로 두고, V${source.number}에만 있는 구간을 비어 있는 프레임에 추가합니다.`} 같은 동작으로 이어지므로 피드백·레퍼런스·비교가 버전 사이에 맞춰집니다. 수정 메모는 복사하지 않으며, 저장 전까지 편집 중 상태로 확인할 수 있습니다.
            {source.frameCount > frameCount && ` V${source.number}이(가) 더 길어서 ${frameCount}f 이후 구간은 잘립니다.`}</p>
          <div className="row"><span className="spacer" />
            <button className="btn ghost sm" onClick={() => setCopyOpen(false)}>닫기</button>
            <button className="btn primary sm" onClick={() => { onCopy(source.id, mode); setCopyOpen(false); }}>V{source.number} 구간 가져오기</button></div>
        </div>}
        {editing && <div className="row" style={{ marginBottom: 10, flexWrap: 'wrap' }}>
          <button className="btn sm" onClick={onSplit} title="재생 위치에서 나누기 (S)"><Scissors size={13} />재생 위치에서 나누기 <span className="kbd">S</span></button>
          <button className="btn sm" onClick={onAdd} title="빈 프레임에 구간 추가"><Plus size={13} />빈 곳에 추가</button>
        </div>}
        {editing && <datalist id="segment-name-presets">{SEGMENT_NAME_PRESETS.flatMap((group) => group.names).map((name) => <option key={name} value={name} />)}</datalist>}
        {editing && <p className="hint" style={{ margin: '0 0 12px' }}>구간을 누르면 예시 이름(준비, 액션, 팔로스루…)을 바로 고를 수 있습니다. 타임라인에서 양끝을 끌면 길이가 바뀌고, 가운데를 끌면 길이를 유지한 채 이동합니다. 맞닿은 구간은 경계가 함께 조정됩니다. 재생 위치는 위의 눈금이나 프레임 줄에서 옮기세요. 이전 버전에서 이어온 구간은 이름이나 프레임이 바뀌어도 같은 동작으로 이어집니다.
          {covered < frameCount && <> 구간에 포함되지 않은 프레임이 {frameCount - covered}개 있습니다.</>}</p>}
        {segments.map((segment, index) => {
          const before = segmentForMotion(previous, segment.motionId);
          const moved = before && (before.start !== segment.start || before.end !== segment.end);
          const renamed = before && before.name !== segment.name;
          const color = SEGMENT_COLORS[segment.color % SEGMENT_COLORS.length];
          return <div key={segment.motionId} className={`seg-card${selectedMotion === segment.motionId ? ' selected' : ''}`} onClick={() => onSelect(segment)}>
            <div className="seg-card-head">
              {editing
                ? <button className="seg-swatch" style={{ background: color, border: 0, cursor: 'pointer', width: 14, height: 14 }} title="색 바꾸기"
                  onClick={(event) => { event.stopPropagation(); update(index, { color: (segment.color + 1) % SEGMENT_COLORS.length }); }} />
                : <span className="seg-swatch" style={{ background: color }} />}
              {editing
                ? <input className="input sm" list="segment-name-presets" value={segment.name} onClick={(event) => event.stopPropagation()} onChange={(event) => update(index, { name: event.target.value })} />
                : <b style={{ fontSize: 13.5 }}>{segment.name}</b>}
              <span className="spacer" />
              <span className="mono muted" style={{ fontSize: 12 }}>{rangeLabel(segment)}</span>
            </div>
            {editing && selectedMotion === segment.motionId && <div className="seg-presets" onClick={(event) => event.stopPropagation()}>
              {SEGMENT_NAME_PRESETS.map((group) => <div key={group.group} className="seg-preset-row">
                <span className="muted">{group.group}</span>
                {group.names.map((name) => <button key={name} type="button" className="chip" title={`이름을 "${name}"(으)로`}
                  onClick={() => update(index, { name: uniqueSegmentName(segments, name, 1, segment) })}>{name}</button>)}
              </div>)}
            </div>}
            {previous && (before ? (moved || renamed) && <div className="seg-diff">
              V{previous.number}: {renamed && <><b>{before.name}</b> · </>}{rangeLabel(before)}{moved && <> → <b>{rangeLabel(segment)}</b></>}
            </div> : <div className="seg-diff"><b>새 구간</b></div>)}
            {segment.mergedFrom.length > 0 && <div className="seg-diff">합쳐진 이전 구간 {segment.mergedFrom.length}개 포함</div>}
            {editing ? <>
              <textarea className="textarea" style={{ minHeight: 56, fontSize: 13 }} placeholder="이 버전에서 수정한 내용 (수정 메모)" value={segment.memo}
                onClick={(event) => event.stopPropagation()} onChange={(event) => update(index, { memo: event.target.value })} />
              <div className="row">
                {index < segments.length - 1 && <button className="btn ghost sm" onClick={(event) => { event.stopPropagation(); onChange(mergeWithNext(segments, index)); }}>다음 구간과 합치기</button>}
                <span className="spacer" />
                {segments.length > 1 && <button className="btn ghost icon sm danger" title="구간 삭제" onClick={(event) => { event.stopPropagation(); onChange(segments.filter((_, i) => i !== index)); }}><Trash size={13} /></button>}
              </div>
            </> : segment.memo ? <div className="memo">{segment.memo}</div> : <div className="memo muted" style={{ fontSize: 12 }}>수정 메모 없음</div>}
          </div>;
        })}
      </div>
    </div>
    {editing && <div className="composer">
      <div className="row"><button className="btn" onClick={onCancel}>취소</button><span className="spacer" /><button className="btn primary" disabled={saving} onClick={onSave}>{saving ? '저장 중…' : '구간 저장'}</button></div>
    </div>}
  </>;
}
