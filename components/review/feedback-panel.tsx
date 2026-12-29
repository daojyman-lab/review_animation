'use client';

import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Feedback, Segment, Version, WorkPayload } from '@/lib/types';
import type { FrameRange } from './compare-ranges';
import { frameLabel } from './feedback-range';
import { timeAgo } from '../api';
import { Avatar } from '../ui';
import { Check, Pen, Reply, Trash } from '../icons';
import { defaultFeedbackFilters, type FeedbackFilters, type filterFeedback, segmentAt, segmentForMotion } from './logic';

type Scope = 'frame' | 'range' | 'motion' | 'version';
export type FeedbackInput = { text: string; scope: Scope; parentId?: string; range?: FrameRange };

type Props = {
  data: WorkPayload;
  version: Version;
  frame: number;
  list: ReturnType<typeof filterFeedback>;
  onFilter: (filters: FeedbackFilters) => void;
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
};

export function FeedbackPanel({ data, version, frame, list, onFilter, activeId, onOpen, bounds, range, rangeText, setRangeText, onToggleDraw, drawing, onSubmit,
  onToggleDone, onEdit, onDelete, onReassign, composerRef, canReassign, follow, onFollowChange, followIds, playing }: Props) {
  const { filters, versions, motions, groups, openCount, replies } = list;
  const filtered = !!filters.versionId || !!filters.motionId || filters.status !== 'all';
  function changeFilters(next: FeedbackFilters) {
    if (scroller.current) scroller.current.scrollTop = 0;
    onFilter(next);
  }
  const [text, setText] = useState('');
  const [scope, setScope] = useState<Scope>('frame');
  const [busy, setBusy] = useState(false);
  const segmentHere = segmentAt(version.segments, frame);
  function chooseScope(next: Scope) {
    setRangeText(next === 'range' ? frame + '~' + frame : null);
    setScope(next === 'range' ? 'frame' : next);
  }
  const effectiveScope: Scope = rangeText !== null ? 'range' : scope === 'version' ? 'version' : scope === 'motion' && segmentHere ? 'motion' : 'frame';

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

  // The composer follows every frame. The discussion only changes when a
  // highlighted note changes. Keep its actions connected to the latest edit state.
  const handlers = useRef({ onOpen, onToggleDone, onEdit, onDelete, onSubmit, onReassign });
  useLayoutEffect(() => {
    handlers.current = { onOpen, onToggleDone, onEdit, onDelete, onSubmit, onReassign };
  });
  const threads = useMemo(() => {
    const actions = {
      onOpen: (item: Feedback) => handlers.current.onOpen(item),
      onToggleDone: (item: Feedback) => handlers.current.onToggleDone(item),
      onEdit: (item: Feedback, text: string) => handlers.current.onEdit(item, text),
      onDelete: (item: Feedback) => handlers.current.onDelete(item),
      onReply: (parentId: string, text: string) => handlers.current.onSubmit({ text, scope: 'frame', parentId }),
    };
    const highlighted = new Set(followKey.split(','));
    return groups.map(({ version: source, items }) => <div key={source.id} className="side-section">
      <h4>V{source.number} 피드백 <span className="n">{items.length}</span></h4>
      {items.map(item => {
        const earlier = source.number < version.number;
        const linked = segmentForMotion(version, item.motionId);
        const canLink = earlier && canReassign && item.motionId && version.segments.length > 0 && (!linked || version.segments.length > 1);
        const motion = segmentForMotion(source, item.motionId) ?? linked;
        return <Item key={item.id} item={item} data={data} replies={replies.get(item.id) ?? []} active={activeId === item.id}
          here={item.endFrame != null ? highlighted.has(item.id) : lit.includes(item.id)} {...actions}
          originLabel={filters.versionId ? undefined : `V${source.number}`}
          motionLabel={item.frame === null && item.motionId ? motion?.name ?? '삭제된 구간' : null}
          reassign={canLink ? { segments: version.segments, orphan: !linked, onPick: motionId => handlers.current.onReassign(item, motionId) } : undefined} />;
      })}
    </div>);
  }, [groups, version, canReassign, data, replies, activeId, followKey, lit, filters.versionId]);

  return <>
    <div className="feedback-feed">
      <div className="filter-bar">
        <div className="feedback-selects">
          <select className="select sm" aria-label="피드백 버전" value={filters.versionId}
            onChange={e => changeFilters({ ...filters, versionId: e.target.value })}>
            <option value="">전체 버전</option>
            {versions.map(v => <option key={v.id} value={v.id}>V{v.number}{v.id === version.id ? ' (현재)' : ''}</option>)}
          </select>
          <select className="select sm" aria-label="피드백 구간" value={filters.motionId}
            onChange={e => changeFilters({ ...filters, motionId: e.target.value })}>
            <option value="">전체 구간</option>
            <option value="general">버전 총평</option>
            {motions.map(({ segment, number, shared }) => <option key={segment.motionId} value={segment.motionId}>
              {segment.name}{filters.versionId || versions.length === 1 ? ` · ${segment.start}–${segment.end}f` : shared ? '' : ` · V${number}`}
            </option>)}
            <option value="unassigned">구간 미지정</option>
          </select>
          <button className="btn ghost sm" disabled={!filtered} onClick={() => changeFilters(defaultFeedbackFilters)}
            aria-label="피드백 필터 초기화" title="피드백 필터 초기화">초기화</button>
        </div>
        <div className="feedback-status">
          {(['all', 'open', 'done'] as const).map(status => <button key={status} className="chip" aria-pressed={filters.status === status}
            onClick={() => changeFilters({ ...filters, status })}>
            {status === 'all' ? '전체' : status === 'open' ? `미해결 ${openCount}` : '완료'}</button>)}
          <span className="spacer" />
          <button className="chip" aria-pressed={follow} onClick={() => onFollowChange(!follow)}
            title="선택한 조건에 맞는 피드백이 있는 프레임에서 해당 피드백을 보여줍니다"><span className="filter-extra">현재 프레임 </span>따라가기</button>
        </div>
      </div>
      <div className="side-scroll" ref={scroller}>
        {!groups.length && <div className="empty" style={{ padding: '28px 8px' }}>
          <h3>{filtered ? '조건에 맞는 피드백이 없습니다' : '아직 피드백이 없습니다'}</h3>
          {!filtered && data.permissions.canComment && <span>프레임을 고른 뒤 코멘트를 남겨 보세요.</span>}
        </div>}
        {threads}
      </div>
    </div>
    {data.permissions.canComment && <div className="composer">
      <div className="composer-meta">
        <button className="target-chip" aria-pressed={effectiveScope === 'version'} onClick={() => chooseScope('version')}
          title="프레임 지정 없이 이 버전 전체에 대한 코멘트">V{version.number} 전체</button>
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
      <textarea ref={composerRef} className="textarea" rows={2} aria-label="피드백 내용" placeholder={effectiveScope === 'range' ? '선택한 프레임 범위에 코멘트 남기기…' : effectiveScope === 'version' ? `프레임 지정 없이 V${version.number} 전체에 대한 코멘트…` : effectiveScope === 'frame' ? `${frame}f에 코멘트 남기기…` : `${segmentHere?.name} 구간 전체에 대한 코멘트…`}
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
      {!draft && canDelete && <button className="btn ghost icon sm quiet-danger" title={label + ' 삭제'} aria-label={label + ' 삭제'}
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

function Item({ item, data, replies, active, here, onOpen, originLabel, motionLabel, onToggleDone, onEdit, onDelete, onReply, reassign }: {
  item: Feedback; data: WorkPayload; replies: Feedback[]; active: boolean; here?: boolean; onOpen: (item: Feedback) => void; originLabel?: string; motionLabel?: string | null;
  reassign?: { segments: Segment[]; orphan?: boolean; onPick: (motionId: string) => void };
  onToggleDone: Props['onToggleDone']; onEdit: Props['onEdit']; onDelete: Props['onDelete']; onReply: (parentId: string, text: string) => Promise<boolean>;
}) {
  const cameras = data.versions.find((version) => version.id === item.versionId)?.views;
  const camera = cameras && cameras.length > 1 && cameras.find((view) => item.viewId ? view.id === item.viewId : item.source === 'syncsketch' && view.primary);
  const [replying, setReplying] = useState(false);
  const [value, setValue] = useState('');
  const input = useRef<HTMLInputElement>(null);
  return <div data-fb={item.id} className={`fb${active ? ' active' : ''}${here ? ' here' : ''}${item.done ? ' done' : ''}`} onClick={() => onOpen(item)}>
    <Message item={item} data={data} onToggleDone={onToggleDone} onEdit={onEdit} onDelete={onDelete} replyCount={replies.length}>
      <div className="fb-tags">
        {originLabel && <span className="frame-tag origin" title="작성된 버전">{originLabel}</span>}
        {item.frame !== null && <span className="frame-tag">{frameLabel(item)}</span>}
        {camera && <span className="frame-tag seg-tag">{camera.name}</span>}
        {motionLabel && <span className="frame-tag seg-tag">구간 · {motionLabel}</span>}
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
