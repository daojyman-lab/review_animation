'use client';

import { useEffect, useMemo, useState } from 'react';
import { api } from '../api';
import * as I from '../icons';
import { TopBar } from './top-bar';

type Item = { key: string; t: number; pose: string; text: string; emph: boolean; frame: number | null; frameEnd: number | null };
type Payload = { video: string; recordedAt: string | null; maxFile: string | null; items: Item[] };
type Version = { id: string; number: number; frameCount: number; imported: string[] };
type Data = {
  payload: Payload;
  projects: { id: string; name: string; works: { id: string; name: string; versions: Version[] }[] }[];
  guess: { projectId: string; workId: string; offset: number; remembered: boolean } | null;
};
type Result = { added: number; duplicate: number; reviewUrl: string };

const two = (n: number) => String(n).padStart(2, '0');
const clock = (seconds: number) => {
  const s = Math.floor(seconds);
  const h = Math.floor(s / 3600);
  return h ? `${h}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}` : `${two(Math.floor(s / 60))}:${two(s % 60)}`;
};

export function LectureImport({ user, stageId }: { user: { name: string; email: string }; stageId: string }) {
  const [data, setData] = useState<Data | null>(null);
  const [projectId, setProjectId] = useState('');
  const [workId, setWorkId] = useState('');
  const [versionId, setVersionId] = useState('');
  const [offset, setOffset] = useState(0);
  const [skip, setSkip] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(stageId ? null : 'fcsub에서 보낸 주소로 열어 주세요.');

  async function load(keepTarget: boolean) {
    const loaded = await api<Data>(`/api/import/lecture?id=${encodeURIComponent(stageId)}`);
    setData(loaded);
    if (keepTarget) return;
    const project = loaded.projects.find((p) => p.id === loaded.guess?.projectId) ?? loaded.projects[0];
    const work = project?.works.find((w) => w.id === loaded.guess?.workId);
    setProjectId(project?.id ?? '');
    setWorkId(work?.id ?? '');
    setVersionId(work?.versions.at(-1)?.id ?? '');
    setOffset(loaded.guess?.offset ?? 0);
  }

  useEffect(() => {
    if (!stageId) return;
    void load(false).catch((reason: Error) => setError(reason.message));
  }, [stageId]);

  const project = data?.projects.find((p) => p.id === projectId);
  const work = project?.works.find((w) => w.id === workId);
  const version = work?.versions.find((v) => v.id === versionId);
  const imported = useMemo(() => new Set(version?.imported ?? []), [version]);
  const chosen = data ? data.payload.items.filter((item) => !skip.has(item.key) && !imported.has(item.key)) : [];
  const ready = !!version && chosen.length > 0;

  function toggle(key: string) {
    setSkip((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key); else next.add(key);
      return next;
    });
  }

  async function run() {
    if (!data || !ready) return;
    setBusy(true); setError(null);
    try {
      const done = await api<Result>('/api/import/lecture', {
        method: 'POST', json: { id: stageId, projectId, workId, versionId, offset, keys: chosen.map((item) => item.key) },
      });
      setResult(done);
      await load(true);
    } catch (reason) { setError(reason instanceof Error ? reason.message : '가져오지 못했습니다.'); }
    setBusy(false);
  }

  const frameOf = (item: Item) => {
    if (item.frame === null || !version) return null;
    return Math.min(Math.max(0, item.frame - offset), Math.max(0, version.frameCount - 1));
  };

  return <div>
    <TopBar user={user}><div className="crumbs"><I.ChevronRight size={12} /><strong>수업 피드백 가져오기</strong></div></TopBar>
    <main className="import-page">
      {!data && <section className="card import-card" style={{ cursor: 'default' }}>
        <h2>수업 피드백 가져오기</h2>
        {error ? <div className="hint" style={{ color: 'var(--danger)' }}>{error}</div> : <span className="hint">불러오는 중…</span>}
      </section>}

      {data && <section className="card import-card" style={{ cursor: 'default' }}>
        <div className="row"><span className="sync-badge fcsub">수업</span><h2 style={{ margin: 0 }}>{data.payload.video}</h2></div>
        <p className="hint" style={{ margin: 0 }}>
          피드백 {data.payload.items.length}줄{data.payload.maxFile ? ` · 화면의 맥스 파일: ${data.payload.maxFile}` : ''}
          {data.guess ? (data.guess.remembered ? ' · 지난번에 고른 작업으로 골라 두었어요' : ' · 파일 이름이 비슷한 작업으로 골라 두었어요') : ''}
        </p>
        <div className="import-grid">
          <label className="field"><span>프로젝트</span>
            <select className="select" value={projectId} onChange={(event) => {
              const next = data.projects.find((p) => p.id === event.target.value);
              setProjectId(event.target.value); setWorkId(''); setVersionId('');
              if (next?.works.length === 1) { setWorkId(next.works[0].id); setVersionId(next.works[0].versions.at(-1)?.id ?? ''); }
            }}>
              {!projectId && <option value="">프로젝트 선택</option>}
              {data.projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select></label>
          <label className="field"><span>작업</span>
            <select className="select" value={workId} onChange={(event) => {
              setWorkId(event.target.value);
              setVersionId(project?.works.find((w) => w.id === event.target.value)?.versions.at(-1)?.id ?? '');
            }}>
              <option value="">작업 선택</option>
              {project?.works.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select></label>
          <label className="field"><span>버전</span>
            <select className="select" value={versionId} disabled={!work} onChange={(event) => setVersionId(event.target.value)}>
              {!work?.versions.length && <option value="">버전 없음</option>}
              {work && [...work.versions].reverse().map((v) => <option key={v.id} value={v.id}>V{v.number}</option>)}
            </select></label>
        </div>
        {work && !work.versions.length && <div className="hint" style={{ color: 'var(--warn)' }}>이 작업에는 아직 영상이 없어요. 먼저 버전을 올린 뒤 이 화면을 새로고침하세요.</div>}
        <label className="field" style={{ maxWidth: 360 }}><span>프레임 보정 (맥스 프레임 − 영상 프레임)</span>
          <input className="input" type="number" value={offset} onChange={(event) => setOffset(Math.round(Number(event.target.value) || 0))} />
        </label>
        <p className="hint" style={{ margin: 0 }}>렌더 영상이 맥스 0프레임부터 시작하면 0 그대로 두세요. 이 앱은 0부터 셉니다. 고른 작업과 보정 값은 이 맥스 파일 이름으로 기억해요.</p>

        <div className="lecture-list">
          {data.payload.items.map((item) => {
            const done = imported.has(item.key);
            const frame = frameOf(item);
            return <label key={item.key} className={`lecture-item${done ? ' done' : ''}`}>
              <input type="checkbox" checked={done || !skip.has(item.key)} disabled={done} onChange={() => toggle(item.key)} />
              <span className="frame-tag">{frame === null ? '전체' : `${frame}f`}</span>
              <span className="lecture-time">{clock(item.t)}</span>
              <span className="lecture-text">{item.emph && <b>★ </b>}{item.pose && <b>{item.pose}</b>}{item.pose && item.text ? ' — ' : ''}{item.text}</span>
              {done && <span className="hint">이미 있음</span>}
            </label>;
          })}
        </div>

        {error && <div className="hint" style={{ color: 'var(--danger)' }}>{error}</div>}
        {result && <div className="import-result">
          <I.Check size={16} /><span>피드백 {result.added}개를 프레임 코멘트로 넣었어요.{result.duplicate ? ` (이미 있던 ${result.duplicate}개는 건너뜀)` : ''}</span>
          <span className="spacer" /><a className="btn sm" href={result.reviewUrl}>리뷰 화면에서 보기</a>
        </div>}
        <div className="row"><span className="hint">{chosen.length}개 선택</span><span className="spacer" />
          <button className="btn primary" disabled={busy || !ready} onClick={() => void run()}>{busy ? '가져오는 중…' : '가져오기'}</button></div>
      </section>}
    </main>
  </div>;
}
