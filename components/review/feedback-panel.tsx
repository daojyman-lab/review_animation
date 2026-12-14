'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type { Feedback, Segment, Version, WorkPayload } from '@/lib/types';
import type { FrameRange } from './compare-ranges';
import { frameLabel } from './feedback-range';
import { timeAgo } from '../api';
import { Avatar } from '../ui';
import { Check, Pen, Reply, Trash } from '../icons';
import { carriedTodos, orphanTodos, repliesOf, segmentAt, topLevel } from './logic';

type Filter = 'all' | 'open' | 'done';
type Scope = 'frame' | 'range' | 'motion' | 'version';
export type FeedbackInput = { text: string; scope: Scope; parentId?: string; range?: FrameRange };

const isGeneral = (item: Feedback) => item.frame === null && !item.motionId;

type Props = {
  data: WorkPayload;
  version: Version;
  frame: number;
  selectedMotion: string | null;
  activeId: string | null;
  onOpen: (item: Feedback) => void;
  bounds: FrameRange;
  range: FrameRange | null;
  rangeText: string | null;
  setRangeText: (text: string | null) => void;
  onToggleDraw: () => void;
  drawing: boolean;
  onSubmit: (input: FeedbackInput) => Promise<boolean>;
  onToggleDone: (item: Feedback) => void;
  onEdit: (item: Feedback, text: string) => Promise<boolean>;
  onDelete: (item: Feedback) => void;
  onReassign: (item: Feedback, motionId: string) => void;
  composerRef: React.RefObject<HTMLTextAreaElement | null>;
  canReassign: boolean;
  /** Follow the playhead: highlight and scroll to feedback on the current frame. */
  follow: boolean;
  onFollowChange: (value: boolean) => void;
  followIds: string[];
  playing: boolean;
  /** Show earlier versions' feedback that carries over onto this version. */
  showEarlier: boolean;
  onShowEarlierChange: (value: boolean) => void;
};

export function FeedbackPanel({ data, version, frame, selectedMotion, activeId, onOpen, bounds, range, rangeText, setRangeText, onToggleDraw, drawing, onSubmit,
  onToggleDone, onEdit, onDelete, onReassign, composerRef, canReassign, follow, onFollowChange, followIds, playing, showEarlier, onShowEarlierChange }: Props) {
  const [filter, setFilter] = useState<Filter>('all');
  const [onlyMotion, setOnlyMotion] = useState(false);
  const [text, setText] = useState('');
  const [scope, setScope] = useState<Scope>('frame');
  const [busy, setBusy] = useState(false);
  const versionName = (id: string) => `V${data.versions.find((item) => item.id === id)?.number ?? '?'}`;
  const motionName = (motionId: string | null, source?: Version) => {
    if (!motionId) return null;
    for (const v of source ? [source, ...data.versions] : [version, ...data.versions]) {
      const segment = v.segments.find((item) => item.motionId === motionId || item.mergedFrom.includes(motionId));
      if (segment) return segment.name;
    }
    return null;
  };
  const segmentHere = segmentAt(version.segments, frame);
  function chooseScope(next: Scope) {
    setRangeText(next === 'range' ? frame + '~' + frame : null);
    setScope(next === 'range' ? 'frame' : next);
  }
  const effectiveScope: Scope = rangeText !== null ? 'range' : scope === 'version' ? 'version' : scope === 'motion' && segmentHere ? 'motion' : 'frame';

  const own = useMemo(() => {
    const items = topLevel(data.feedback).filter((item) => item.versionId === version.id);
    const anchor = (item: Feedback) => item.frame ?? version.segments.find((segment) => segment.motionId === item.motionId)?.start ?? 0;
    return items.sort((a, b) => anchor(a) - anchor(b) || a.createdAt - b.createdAt);
  }, [data.feedback, version]);
  const allCarried = useMemo(() => carriedTodos(data.feedback, data.versions, version), [data.feedback, data.versions, version]);
  const allOrphans = useMemo(() => canReassign ? orphanTodos(data.feedback, data.versions, version) : [], [data, version, canReassign]);
  const carried = showEarlier ? allCarried : [];
  const orphans = showEarlier ? allOrphans : [];
  const earlierCount = allCarried.length + allOrphans.length;

  const selected = version.segments.find((s) => s.motionId === selectedMotion);
  const pass = (item: Feedback) => (filter === 'all' || (filter === 'open' ? !item.done : item.done))
    && (!onlyMotion || !selectedMotion || item.motionId === selectedMotion || (item.frame !== null && selected && item.frame <= selected.end && (item.endFrame ?? item.frame) >= selected.start));
  const general = own.filter(isGeneral);
  const visibleGeneral = general.filter((item) => filter === 'all' || (filter === 'open' ? !item.done : item.done));
  const visibleOwn = own.filter((item) => !isGeneral(item)).filter(pass);
  const visibleCarried = carried.filter(pass);
  const openCount = own.filter((item) => !item.done).length + carried.filter((item) => !item.done).length;

  // Which notes are "here". While playing, a frame's notes stay lit until the next noted frame so they can be read.
  const [lit, setLit] = useState<string[]>([]);
  const followKey = followIds.join(',');
  useEffect(() => {
    if (followIds.length) setLit(followIds);
    else if (!playing) setLit([]);
  }, [followKey, playing]);
  const scroller = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = scroller.current;
    if (!box || !followIds.length) return;
    // Don't yank the list away from a reply being typed.
    if (box.contains(document.activeElement) && document.activeElement !== box) return;
    const target = box.querySelector<HTMLElement>(`[data-fb="${CSS.escape(followIds[0])}"]`);
    target?.scrollIntoView({ block: 'nearest', behavior: playing ? 'auto' : 'smooth' });
  }, [followKey]);

  async function submit() {
    if (busy) return;
    if (!text.trim() || (effectiveScope === 'range' && !range)) return;
    setBusy(true);
    const ok = await onSubmit({ text, scope: effectiveScope, range: range ?? undefined });
    setBusy(false);
    if (ok) setText('');
  }

  const actions = { onOpen, onToggleDone, onEdit, onDelete,
    onReply: (parentId: string, value: string) => onSubmit({ text: value, scope: 'frame', parentId }),
  };

  return <>
    <div className="filter-bar">
      {(['all', 'open', 'done'] as Filter[]).map((value) => <button key={value} className="chip" aria-pressed={filter === value} onClick={() => setFilter(value)}>
        {value === 'all' ? '전체' : value === 'open' ? `미해결 ${openCount}` : '완료'}</button>)}
      <span className="spacer" />
      {selectedMotion && <button className="chip" aria-pressed={onlyMotion} onClick={() => setOnlyMotion(!onlyMotion)}>선택 구간만</button>}
      {(earlierCount > 0 || !showEarlier) && <button className="chip" aria-pressed={showEarlier} onClick={() => onShowEarlierChange(!showEarlier)}
        title={showEarlier ? '이전 버전에서 이어진 피드백을 숨기고 이 버전 피드백만 봅니다' : '이전 버전에서 이어진 피드백을 다시 보여줍니다'}>
        이전 버전<span className="filter-extra"> 피드백</span>{earlierCount > 0 && ` ${earlierCount}`}</button>}
      <button className="chip" aria-pressed={follow} onClick={() => onFollowChange(!follow)}
        title="켜 두면 피드백이 있는 프레임에 오면 피드백 탭으로 넘어가 해당 피드백을 보여줍니다"><span className="filter-extra">현재 프레임 </span>따라가기</button>
    </div>
    <div className="side-scroll" ref={scroller}>
      {visibleGeneral.length > 0 && <div className="side-section general-section">
        <h4>{versionName(version.id)} 전체 피드백 <span className="n">{visibleGeneral.length}</span></h4>
        {visibleGeneral.map((item) => <Item key={item.id} item={item} data={data} active={activeId === item.id} {...actions} />)}
      </div>}
      {visibleCarried.length > 0 && <div className="side-section">
        <h4>이전 버전에서 이어진 할 일 <span className="n">{visibleCarried.length}</span></h4>
        {visibleCarried.map((item) => <Item key={item.id} item={item} data={data} active={activeId === item.id} {...actions} carried
          originLabel={`${versionName(item.versionId)}${item.frame !== null ? ` · ${frameLabel(item)}` : ''}`} motionLabel={motionName(item.motionId)}
          reassign={canReassign && version.segments.length > 1 ? { segments: version.segments, onPick: (motionId) => onReassign(item, motionId) } : undefined} />)}
      </div>}
      <div className="side-section">
        <h4>{versionName(version.id)} {general.length ? '프레임 · 구간 피드백' : '피드백'} <span className="n">{visibleOwn.length}</span></h4>
        {visibleOwn.length === 0 && <div className="empty" style={{ padding: '28px 8px' }}>
          <h3>{own.length > general.length ? '조건에 맞는 피드백이 없습니다' : '아직 프레임 피드백이 없습니다'}</h3>
          {own.length === general.length && data.permissions.canComment && <span>프레임을 고른 뒤 코멘트를 남기거나 스케치하세요.</span>}
        </div>}
        {visibleOwn.map((item) => <Item key={item.id} item={item} data={data} active={activeId === item.id} here={item.endFrame != null ? followIds.includes(item.id) : lit.includes(item.id)} {...actions}
          motionLabel={item.frame === null ? motionName(item.motionId) : null} />)}
      </div>
      {orphans.length > 0 && <div className="side-section">
        <h4 style={{ color: 'var(--warn)' }}>연결할 구간이 없는 할 일 <span className="n">{orphans.length}</span></h4>
        <p className="hint" style={{ margin: '0 0 8px' }}>구간이 나뉘거나 삭제되어 이어갈 곳이 없는 미해결 피드백입니다. 이어갈 구간을 골라 주세요.</p>
        {orphans.map((item) => <Item key={item.id} item={item} data={data} active={activeId === item.id} {...actions} carried
          originLabel={`${versionName(item.versionId)}${item.frame !== null ? ` · ${frameLabel(item)}` : ''}`}
          motionLabel={motionName(item.motionId) ?? '삭제된 구간'}
          reassign={{ segments: version.segments, orphan: true, onPick: (motionId) => onReassign(item, motionId) }} />)}
      </div>}
    </div>
    {data.permissions.canComment && <div className="composer">
      <div className="composer-meta">
        <button className="target-chip" aria-pressed={effectiveScope === 'version'} onClick={() => chooseScope('version')}
          title="프레임 지정 없이 이 버전 전체에 대한 코멘트">{versionName(version.id)} 전체</button>
        <button className="target-chip" aria-pressed={effectiveScope === 'frame'} onClick={() => chooseScope('frame')}>{frame}f 프레임</button>
        <button className="target-chip" aria-pressed={effectiveScope === 'range'} onClick={() => chooseScope('range')}
          title="시작~끝 프레임 입력 또는 타임라인에서 Shift+드래그">범위</button>
        <button className="target-chip" aria-pressed={effectiveScope === 'motion'} disabled={!segmentHere} onClick={() => chooseScope('motion')}
          title={segmentHere ? '동작 전체에 대한 코멘트' : '이 프레임은 구간 밖입니다'}>{segmentHere ? segmentHere.name : '구간 없음'}</button>
        <span className="spacer" />
        <button className={`btn sm icon${drawing ? ' active' : ''}`} onClick={onToggleDraw} title="스케치 자동 저장 (D)" aria-label="스케치"><Pen size={13} /></button>
      </div>
      {rangeText !== null && <div className="feedback-range">
        <input className="input sm mono" aria-label="피드백 프레임 범위" title="예시 183~185"  placeholder="183~185" value={rangeText} aria-invalid={!range}
          onFocus={(e) => e.target.select()} onChange={(e) => setRangeText(e.target.value)} />
        <button className="btn sm" disabled={!range || frame < bounds.start || frame > bounds.end}
          onClick={() => range && setRangeText(Math.min(range.start, frame) + '~' + Math.max(range.start, frame))}>현재까지</button>
        <span className="hint">{range ? (range.end - range.start + 1) + '프레임' : bounds.start + '~' + bounds.end + 'f 안에서 입력'}</span>
      </div>}
      <textarea ref={composerRef} className="textarea" rows={2} aria-label="피드백 내용" placeholder={effectiveScope === 'range' ? '선택한 프레임 범위에 코멘트 남기기…' : effectiveScope === 'version' ? `프레임 지정 없이 ${versionName(version.id)} 전체에 대한 코멘트…` : effectiveScope === 'frame' ? `${frame}f에 코멘트 남기기…` : `${segmentHere?.name} 구간 전체에 대한 코멘트…`}
        value={text} onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); void submit(); } if (event.key === 'Escape') event.currentTarget.blur(); }} />
      <div className="row composer-submit"><span className="hint">Ctrl+Enter로 등록</span><span className="spacer" />
        <button className="btn primary sm" disabled={busy || !text.trim() || (effectiveScope === 'range' && !range)} onClick={() => void submit()}>등록</button></div>
    </div>}
  </>;
}

/** Roots and replies have independent drafts and always submit their own record id. */
function Message({ item, data, onEdit, onDelete, onToggleDone, replyCount, children }: {
  item: Feedback; data: WorkPayload; onEdit: Props['onEdit']; onDelete: Props['onDelete'];
  onToggleDone?: Props['onToggleDone']; replyCount?: number; children?: React.ReactNode;
}) {
  const [draft, setDraft] = useState<{ original: Feedback; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const label = item.parentId ? '답글' : '피드백';
  const canEdit = data.permissions.member && item.mine;
  const canDelete = canEdit || data.permissions.admin;
  const changed = !!draft?.text.trim() && draft.text.trim() !== draft.original.text;
  const question = item.parentId ? '이 답글만 삭제할까요?' : replyCount ? '이 피드백과 달린 답글을 모두 삭제할까요?' : '이 피드백을 삭제할까요?';

  async function save() {
    if (!draft || !changed || busy) return;
    setBusy(true);
    try {
      if (await onEdit(draft.original, draft.text.trim())) setDraft(null);
    } finally { setBusy(false); }
  }

  return <>
    <div className="fb-head">
      {onToggleDone && (data.permissions.member
        ? <button className={`check-btn${item.done ? ' on' : ''}`} title={item.done ? '미해결로 되돌리기' : '완료 처리'} onClick={(event) => { event.stopPropagation(); onToggleDone(item); }}><Check size={12} /></button>
        : item.done && <span className="check-btn on"><Check size={12} /></span>)}
      <Avatar name={item.author} size={item.parentId ? 18 : 20} />
      <b title={item.author}>{item.author}</b>
      <span className="time">{timeAgo(item.createdAt)}</span>
      {item.editedAt != null && <span className="fb-edited" title={new Date(item.editedAt).toLocaleString('ko-KR')}>(수정됨)</span>}
      <span className="spacer" />
      {!draft && canEdit && <button className="btn ghost icon sm" title={label + ' 수정'} aria-label={label + ' 수정'}
        onClick={(event) => { event.stopPropagation(); setDraft({ original: item, text: item.text }); }}><Pen size={13} /></button>}
      {!draft && canDelete && <button className="btn ghost icon sm" title={label + ' 삭제'} aria-label={label + ' 삭제'}
        onClick={(event) => { event.stopPropagation(); if (confirm(question)) onDelete(item); }}><Trash size={13} /></button>}
    </div>
    {children}
    {draft ? <div className="fb-editor" onClick={(event) => event.stopPropagation()}>
      <textarea className="textarea" aria-label={label + ' 내용 수정'} autoFocus maxLength={4000} rows={3} disabled={busy}
        value={draft.text} onChange={(event) => setDraft({ ...draft, text: event.target.value })}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Escape') { event.preventDefault(); setDraft(null); }
          if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); void save(); }
        }} />
      <div className="row">
        <span className="hint">Ctrl+Enter로 저장</span><span className="spacer" />
        <button className="btn ghost sm" disabled={busy} onClick={() => setDraft(null)}>취소</button>
        <button className="btn primary sm" disabled={busy || !changed} onClick={() => void save()}>{busy ? '저장 중…' : '저장'}</button>
      </div>
    </div> : item.text && <div className="fb-text">{item.text}</div>}
  </>;
}

function Item({ item, data, active, here, onOpen, carried, originLabel, motionLabel, onToggleDone, onEdit, onDelete, onReply, reassign }: {
  item: Feedback; data: WorkPayload; active: boolean; here?: boolean; onOpen: (item: Feedback) => void; carried?: boolean; originLabel?: string; motionLabel?: string | null;
  reassign?: { segments: Segment[]; orphan?: boolean; onPick: (motionId: string) => void };
  onToggleDone: Props['onToggleDone']; onEdit: Props['onEdit']; onDelete: Props['onDelete']; onReply: (parentId: string, text: string) => Promise<boolean>;
}) {
  const replies = repliesOf(data.feedback, item.id);
  const cameras = data.versions.find((version) => version.id === item.versionId)?.views;
  const camera = cameras && cameras.length > 1 && cameras.find((view) => item.viewId ? view.id === item.viewId : item.source === 'syncsketch' && view.primary);
  const [replying, setReplying] = useState(false);
  const [value, setValue] = useState('');
  const input = useRef<HTMLInputElement>(null);
  return <div data-fb={item.id} className={`fb${active ? ' active' : ''}${here ? ' here' : ''}${item.done ? ' done' : ''}`} onClick={() => onOpen(item)}>
    <Message item={item} data={data} onToggleDone={onToggleDone} onEdit={onEdit} onDelete={onDelete} replyCount={replies.length}>
      <div className="fb-tags">
        {carried && originLabel && <span className="frame-tag origin" title="작성된 버전과 프레임">{originLabel}</span>}
        {!carried && item.frame !== null && <span className="frame-tag">{frameLabel(item)}</span>}
        {camera && <span className="frame-tag seg-tag">{camera.name}</span>}
        {motionLabel && <span className="frame-tag seg-tag">{carried ? motionLabel : `구간 · ${motionLabel}`}</span>}
        {(item.strokes.length > 0 || item.image) && <span className="frame-tag seg-tag"><Pen size={11} />&nbsp;스케치</span>}
        {item.external && <span className="frame-tag ext">외부</span>}
        {item.source && <span className={`frame-tag src-${item.source}`}>{item.source === 'discord' ? '디스코드' : '싱크스케치'}</span>}
        {item.frame === null && !item.motionId && <span className="frame-tag general-tag">전체</span>}
        {item.done && <span className="frame-tag seg-tag" style={{ color: 'var(--ok)' }}>완료</span>}
      </div>
    </Message>
    {reassign && !item.done && <select className="select sm" title="구간을 나눈 경우 이 할 일을 이어갈 구간을 고르세요" value={reassign.segments.find((s) => s.motionId === item.motionId || s.mergedFrom.includes(item.motionId ?? ''))?.motionId ?? ''}
      onClick={(event) => event.stopPropagation()} onChange={(event) => event.target.value && reassign.onPick(event.target.value)}>
      {reassign.orphan && <option value="">이어갈 구간 선택…</option>}
      {reassign.segments.map((segment) => <option key={segment.motionId} value={segment.motionId}>이어갈 구간: {segment.name} · {segment.start}–{segment.end}f</option>)}
    </select>}
    {replies.length > 0 && <div className="replies">
      {replies.map((reply) => <div className="fb-reply" data-reply={reply.id} key={reply.id}>
        <Message item={reply} data={data} onEdit={onEdit} onDelete={onDelete} />
      </div>)}
    </div>}
    {data.permissions.canComment && (replying
      ? <div className="reply-box" onClick={(event) => event.stopPropagation()}>
        <input ref={input} className="input sm" autoFocus placeholder="답글…" value={value} onChange={(event) => setValue(event.target.value)}
          onKeyDown={async (event) => {
            if (event.key === 'Escape') setReplying(false);
            if (event.key === 'Enter' && value.trim()) { if (await onReply(item.id, value)) { setValue(''); setReplying(false); } }
          }} />
        <button className="btn sm" disabled={!value.trim()} onClick={async () => { if (await onReply(item.id, value)) { setValue(''); setReplying(false); } }}>답글</button>
      </div>
      : <div><button className="btn ghost sm" onClick={(event) => { event.stopPropagation(); setReplying(true); }}><Reply size={12} />답글</button></div>)}
  </div>;
}

export type { Segment };
