'use client';

import { useEffect, useMemo, useState } from 'react';
import { syncSketchBookmarklet } from '@/lib/sync/bookmarklet';
import { api } from '../api';
import * as I from '../icons';
import { TopBar } from './top-bar';

type Note = { id: number; type: string; frame: number | null; text: string | null; author: string; sketch: unknown };
type Payload = { type: 'frame-review-import'; source: 'syncsketch'; url: string; reviewName?: string;
  item: { id: number; name?: string; frames?: number; fps?: number; video?: string[] }; notes: Note[] };
type ImportVersion = { id: string; number: number; linkedViewId: string | null; views: { id: string; name: string; offset: number }[] };
type Targets = {
  projects: { id: string; name: string; canUpload: boolean; works: { id: string; name: string; versions: ImportVersion[] }[] }[];
  previous: { projectId: string; workId: string; versionId: string | null } | null;
};
type Result = { added: number; skipped: number; error: string | null; reviewUrl: string; videoImported: boolean;
  versionNumber: number; viewName: string | null; fpsWarning: number | null };

const NEW = '__new__';

const FROM_SYNCSKETCH = /^https:\/\/([a-z0-9-]+\.)*syncsketch\.com$/;

export function SyncSketchImport({ user }: { user: { name: string; email: string } }) {
  const [payload, setPayload] = useState<Payload | null>(null);
  const [targets, setTargets] = useState<Targets | null>(null);
  const [projectId, setProjectId] = useState('');
  const [workId, setWorkId] = useState('');
  const [versionId, setVersionId] = useState('');
  const [addView, setAddView] = useState(false);
  const [viewName, setViewName] = useState('');
  const [offset, setOffset] = useState('0');
  const [projectName, setProjectName] = useState('');
  const [workName, setWorkName] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [waiting, setWaiting] = useState(true);

  // Ask the SyncSketch tab that opened us for the notes until they arrive, then stop asking.
  // (Each answer replaces the notes, and the choices below reset for a new item, so asking
  // forever kept throwing away the project the user had just picked.)
  useEffect(() => {
    let received: string | null = null;
    const onMessage = (event: MessageEvent) => {
      if (!FROM_SYNCSKETCH.test(event.origin) || event.data?.type !== 'frame-review-import') return;
      const next = event.data as Payload;
      const key = `${next.item.id}:${next.notes.length}:${next.notes.map((note) => note.id).join(',')}`;
      clearInterval(timer);
      if (key === received) return;
      received = key;
      setPayload(next);
      setResult(null);
    };
    window.addEventListener('message', onMessage);
    const ping = () => window.opener?.postMessage('frame-review-ready', '*');
    ping();
    const timer = setInterval(ping, 700);
    const stop = setTimeout(() => setWaiting(false), 4000);
    return () => { window.removeEventListener('message', onMessage); clearInterval(timer); clearTimeout(stop); };
  }, []);

  // React refuses javascript: links in JSX, so the bookmark's address is set directly.
  const bookmarkRef = (element: HTMLAnchorElement | null) => element?.setAttribute('href', syncSketchBookmarklet(window.location.origin));

  // Choices reset only when a different SyncSketch item arrives, not when the same one is sent again.
  const itemId = payload?.item.id ?? null;
  useEffect(() => {
    if (!payload) return;
    let cancelled = false;
    setTargets(null); setError(null); setAddView(false); setOffset('0');
    setViewName((payload.item.name ?? '').replace(/\.[a-z0-9]{2,5}$/i, '').slice(0, 40));
    void api<Targets>(`/api/import/syncsketch?item=${payload.item.id}`).then((data) => {
      if (cancelled) return;
      setTargets(data);
      setProjectName(payload.reviewName || '싱크스케치 리뷰');
      setWorkName(payload.item.name ?? `항목 ${payload.item.id}`);
      // Same item as before: go back to where it went. Otherwise default to a new project with its video.
      const prev = data.previous;
      const project = data.projects.find((p) => p.id === prev?.projectId);
      const work = project?.works.find((w) => w.id === prev?.workId);
      const version = work?.versions.find((v) => v.id === prev?.versionId);
      setProjectId(project?.id ?? NEW);
      setWorkId(work?.id ?? NEW);
      setVersionId(version?.id ?? NEW);
    }).catch((reason: Error) => { if (!cancelled) setError(reason.message); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemId]);

  const project = targets?.projects.find((p) => p.id === projectId);
  const work = project?.works.find((w) => w.id === workId);
  const version = work?.versions.find((v) => v.id === versionId);
  const linked = version?.views.find((v) => v.id === version.linkedViewId);
  const needsVideo = versionId === NEW || addView;
  const invalidOffset = !offset.trim() || !Number.isInteger(Number(offset)) || Number(offset) < 0 || Number(offset) > 1800;
  const duplicate = version?.views.some((v) => v.name.toLowerCase() === viewName.trim().toLowerCase());
  const problem = needsVideo && project && !project.canUpload ? '이 프로젝트에는 영상 업로드 권한이 없습니다. 기존 버전에 피드백만 가져올 수 있어요.'
    : needsVideo && !payload?.item.video?.length ? '영상 주소를 찾지 못했습니다. 싱크스케치에서 영상을 재생한 뒤 다시 보내거나 기존 버전에 피드백만 가져오세요.'
    : addView && linked ? `이미 “${linked.name}” 시점에 연결된 영상입니다. 피드백만 가져오세요.`
    : addView && duplicate ? '이미 등록된 시점 이름입니다. 다른 이름을 입력해 주세요.'
    : addView && invalidOffset ? '시작 프레임은 0~1800 사이의 정수로 입력해 주세요.' : null;
  const ready = !!targets && !problem && (project || projectName.trim()) && (work || workName.trim())
    && (versionId === NEW || !!version) && (!addView || !!viewName.trim());
  const counts = useMemo(() => payload ? {
    comments: payload.notes.filter((note) => note.type !== 'sketch' && note.text?.trim()).length,
    sketches: payload.notes.filter((note) => note.type === 'sketch').length,
  } : null, [payload]);

  async function run() {
    if (!payload || !ready || busy) return;
    setBusy(true); setError(null);
    const target = {
      ...(projectId === NEW ? { newProjectName: projectName } : { projectId }),
      ...(workId === NEW ? { newWorkName: workName } : { workId }),
      versionId: workId === NEW ? NEW : versionId,
      ...(addView ? { newView: { name: viewName.trim(), offset: Number(offset) } } : {}),
    };
    try {
      const done = await api<Result>('/api/import/syncsketch', { method: 'POST', json: { ...target, payload } });
      setResult(done);
      setAddView(false);
      // Later clicks on this page add to the same place instead of making another project.
      const refreshed = await api<Targets>(`/api/import/syncsketch?item=${payload.item.id}`);
      setTargets(refreshed);
      if (refreshed.previous) { setProjectId(refreshed.previous.projectId); setWorkId(refreshed.previous.workId); setVersionId(refreshed.previous.versionId ?? NEW); }
    } catch (reason) { setError(reason instanceof Error ? reason.message : '가져오지 못했습니다.'); }
    setBusy(false);
  }

  const bookmark = <a ref={bookmarkRef} className="btn primary bookmarklet" onClick={(event) => event.preventDefault()} draggable title="북마크바로 끌어다 놓으세요">
    <I.Upload size={14} />프레임 리뷰로 보내기</a>;

  return <div>
    <TopBar user={user}><div className="crumbs"><I.ChevronRight size={12} /><strong>싱크스케치 피드백 가져오기</strong></div></TopBar>
    <main className="import-page">
      {!payload && <section className="card import-card" style={{ cursor: 'default' }}>
        <h2>{waiting && typeof window !== 'undefined' && window.opener ? '싱크스케치에서 노트를 받는 중…' : '싱크스케치 버튼 설치'}</h2>
        <ol className="steps big">
          <li>아래 버튼을 브라우저 <b>북마크바로 끌어다 놓습니다</b>. (북마크바가 안 보이면 Ctrl+Shift+B)<div style={{ marginTop: 10 }}>{bookmark}</div></li>
          <li>싱크스케치에 로그인한 상태로 가져올 리뷰를 열고, 왼쪽 목록에서 영상을 고릅니다.</li>
          <li>북마크바의 <b>프레임 리뷰로 보내기</b>를 누르면 이 화면이 새로 열리고, 붙일 작업과 버전을 고르면 끝입니다.</li>
        </ol>
        <p className="hint">코멘트, 답글, 프레임 번호, 스케치 그림을 가져옵니다. 같은 영상에서 다시 누르면 새로 달린 노트만 더해지고, 수정된 코멘트는 고쳐집니다. 노트는 이 컴퓨터의 프레임 리뷰로만 보내집니다.</p>
      </section>}

      {payload && <section className="card import-card" style={{ cursor: 'default' }}>
        <div className="row"><span className="sync-badge syncsketch">싱크스케치</span><h2 style={{ margin: 0 }}>{payload.item.name ?? `항목 ${payload.item.id}`}</h2></div>
        <p className="hint" style={{ margin: 0 }}>코멘트 {counts!.comments}개 · 스케치 {counts!.sketches}개</p>
        {!targets && !error && <span className="hint">작업 목록을 불러오는 중…</span>}
        {targets && <fieldset className="import-target" disabled={busy} onChange={() => { setResult(null); setError(null); }}>
        <div className="import-grid">
          <label className="field"><span>프로젝트</span>
            <select className="select" value={projectId} onChange={(event) => {
              setProjectId(event.target.value); setWorkId(NEW); setVersionId(NEW); setAddView(false);
            }}>
              <option value={NEW}>+ 새 프로젝트 만들기</option>
              {targets.projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            {projectId === NEW && <input className="input" value={projectName} onChange={(event) => setProjectName(event.target.value)} placeholder="새 프로젝트 이름" />}</label>
          <label className="field"><span>작업</span>
            <select className="select" value={workId} onChange={(event) => {
              const chosen = project?.works.find((w) => w.id === event.target.value);
              setWorkId(event.target.value); setAddView(false);
              setVersionId(project?.canUpload ? NEW : chosen?.versions.at(-1)?.id ?? NEW);
            }}>
              <option value={NEW}>+ 새 작업 만들기</option>
              {project?.works.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
            {workId === NEW && <input className="input" value={workName} onChange={(event) => setWorkName(event.target.value)} placeholder="새 작업 이름" />}</label>
          <label className="field"><span>버전</span>
            <select className="select" value={workId === NEW ? NEW : versionId} disabled={workId === NEW} onChange={(event) => {
              setVersionId(event.target.value); if (event.target.value === NEW) setAddView(false);
            }}>
              <option value={NEW}>{work?.versions.length ? `+ 새 버전 V${(work.versions.at(-1)?.number ?? 0) + 1}` : '+ V1'} (영상 가져오기)</option>
              {work && [...work.versions].reverse().map((v) => <option key={v.id} value={v.id}>V{v.number} · 시점 {v.views.length}개</option>)}
            </select></label>
        </div>
        {!!work?.versions.length && <div className="tabs" role="group" aria-label="가져오기 방식">
          {(['새 버전', '기존 버전에 시점 추가', '피드백만'] as const).map((label, index) =>
            <button key={label} type="button" aria-pressed={index === (versionId === NEW ? 0 : addView ? 1 : 2)}
              disabled={index !== 2 && !project?.canUpload} onClick={() => {
                setResult(null); setError(null); setAddView(index === 1);
                setVersionId(index === 0 ? NEW : version?.id ?? work.versions.at(-1)!.id);
              }}>{label}</button>)}
        </div>}
        {addView && version && <>
          <div className="row">
            <label className="field" style={{ flex: 1 }}><span>새 시점 이름</span>
              <input className="input" maxLength={40} placeholder="측면, 후면…" value={viewName} onChange={(event) => setViewName(event.target.value)} /></label>
            <label className="field"><span>시작 프레임</span>
              <input className="input mono" type="number" min={0} max={1800} value={offset} onChange={(event) => setOffset(event.target.value)} /></label>
          </div>
          <span className="hint">V{version.number}에 있는 시점 · {version.views.map((v) => v.name).join(', ')}</span>
        </>}
        <p className="hint" style={{ margin: 0, color: problem ? 'var(--warn)' : undefined }}>{problem ?? (addView
          ? `기존 영상은 그대로 두고 V${version?.number}에 새 시점과 피드백을 추가합니다. 싱크스케치 Frame 0010은 이 작업의 ${Number(offset) + 9}f입니다.`
          : version ? `V${version.number}의 ${linked?.name ?? version.views[0]?.name ?? '기본 시점'}에 피드백만 가져옵니다. 싱크스케치 Frame 0010은 ${(linked?.offset ?? 0) + 9}f입니다.`
          : '싱크스케치 영상과 피드백으로 새 버전을 만듭니다. 싱크스케치 Frame 0010은 여기서 9f입니다.')}</p>
        </fieldset>}
        {error && <div className="hint" style={{ color: 'var(--danger)' }}>{error}</div>}
        {result && <div className="import-result">
          <I.Check size={16} /><span>V{result.versionNumber}{result.viewName && ` · ${result.viewName}`} {result.videoImported ? result.viewName ? '시점 추가 완료 · ' : '영상 추가 완료 · ' : '· '}새 피드백 {result.added}개{result.skipped ? ` (노트 ${result.skipped}개 건너뜀)` : ''}</span>
          <span className="spacer" /><a className="btn sm" href={result.reviewUrl}>리뷰 화면에서 보기</a>
        </div>}
        {result?.fpsWarning && <div className="hint" style={{ color: 'var(--warn)' }}>이 영상은 {result.fpsWarning}fps입니다. 이 앱은 30fps 기준이라 프레임 번호가 어긋날 수 있어요.</div>}
        <div className="row"><span className="spacer" />
          <button className="btn primary" disabled={busy || !ready} onClick={() => void run()}>{busy ? '가져오는 중…' : result ? '새 노트 다시 가져오기' : addView ? `V${version?.number}에 시점 추가` : '가져오기'}</button></div>
      </section>}

      {payload && <details className="hint import-card"><summary>북마크 버튼을 다시 설치하려면</summary><div style={{ marginTop: 8 }}>{bookmark}</div></details>}
    </main>
  </div>;
}
