'use client';

import { useEffect, useMemo, useState } from 'react';
import { syncSketchBookmarklet } from '@/lib/sync/bookmarklet';
import { api } from '../api';
import * as I from '../icons';
import { TopBar } from './top-bar';

type Note = { id: number; type: string; frame: number | null; text: string | null; author: string; sketch: unknown };
type Payload = { type: 'frame-review-import'; source: 'syncsketch'; url: string; reviewName?: string;
  item: { id: number; name?: string; frames?: number; fps?: number; video?: string[] }; notes: Note[] };
type Targets = {
  projects: { id: string; name: string; works: { id: string; name: string; versions: { id: string; number: number }[] }[] }[];
  previous: { projectId: string; workId: string; versionId: string | null } | null;
};
type Result = { added: number; skipped: number; error: string | null; reviewUrl: string; videoImported: boolean; fpsWarning: number | null };

const NEW = '__new__';

const FROM_SYNCSKETCH = /^https:\/\/([a-z0-9-]+\.)*syncsketch\.com$/;

export function SyncSketchImport({ user }: { user: { name: string; email: string } }) {
  const [payload, setPayload] = useState<Payload | null>(null);
  const [targets, setTargets] = useState<Targets | null>(null);
  const [projectId, setProjectId] = useState('');
  const [workId, setWorkId] = useState('');
  const [versionId, setVersionId] = useState('');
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
    void api<Targets>(`/api/import/syncsketch?item=${payload.item.id}`).then((data) => {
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
    }).catch((reason: Error) => setError(reason.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [itemId]);

  const project = targets?.projects.find((p) => p.id === projectId);
  const ready = (projectId !== NEW || projectName.trim()) && (workId !== NEW || workName.trim()) && (workId === NEW || !!versionId)
    && (!(workId === NEW || versionId === NEW) || !!payload?.item.video?.length);
  const work = project?.works.find((w) => w.id === workId);
  const counts = useMemo(() => payload ? {
    comments: payload.notes.filter((note) => note.type !== 'sketch' && note.text?.trim()).length,
    sketches: payload.notes.filter((note) => note.type === 'sketch').length,
  } : null, [payload]);

  async function run() {
    if (!payload || !ready) return;
    setBusy(true); setError(null);
    const target = {
      ...(projectId === NEW ? { newProjectName: projectName } : { projectId }),
      ...(workId === NEW ? { newWorkName: workName } : { workId }),
      versionId: workId === NEW ? NEW : versionId,
    };
    try {
      const done = await api<Result>('/api/import/syncsketch', { method: 'POST', json: { ...target, payload } });
      setResult(done);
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
        {targets && <div className="import-grid">
          <label className="field"><span>프로젝트</span>
            <select className="select" value={projectId} onChange={(event) => {
              setProjectId(event.target.value); setWorkId(NEW); setVersionId(NEW);
            }}>
              <option value={NEW}>+ 새 프로젝트 만들기</option>
              {targets.projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            {projectId === NEW && <input className="input" value={projectName} onChange={(event) => setProjectName(event.target.value)} placeholder="새 프로젝트 이름" />}</label>
          <label className="field"><span>작업</span>
            <select className="select" value={workId} onChange={(event) => {
              setWorkId(event.target.value); setVersionId(NEW);
            }}>
              <option value={NEW}>+ 새 작업 만들기</option>
              {project?.works.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
            {workId === NEW && <input className="input" value={workName} onChange={(event) => setWorkName(event.target.value)} placeholder="새 작업 이름" />}</label>
          <label className="field"><span>버전</span>
            <select className="select" value={workId === NEW ? NEW : versionId} disabled={workId === NEW} onChange={(event) => setVersionId(event.target.value)}>
              <option value={NEW}>{work?.versions.length ? `+ 새 버전 V${(work.versions.at(-1)?.number ?? 0) + 1}` : '+ V1'} (영상 가져오기)</option>
              {work && [...work.versions].reverse().map((v) => <option key={v.id} value={v.id}>V{v.number} (피드백만)</option>)}
            </select></label>
        </div>}
        <p className="hint" style={{ margin: 0 }}>{(workId === NEW || versionId === NEW)
          ? payload.item.video?.length ? '싱크스케치 영상을 내려받아 새 버전으로 넣고, 피드백을 그 버전에 붙입니다. 영상 크기에 따라 시간이 걸릴 수 있어요.'
            : '이 영상의 파일 주소를 찾지 못했습니다. 싱크스케치에서 영상을 재생한 뒤 버튼을 다시 누르거나, 기존 버전을 골라 피드백만 가져오세요.'
          : '고른 버전에 피드백만 붙입니다.'}</p>
        <p className="hint" style={{ margin: 0 }}>싱크스케치의 Frame 0010은 여기서 9f입니다 (이 앱은 0부터 셉니다). 같은 그림의 같은 장면에 붙습니다.</p>
        {error && <div className="hint" style={{ color: 'var(--danger)' }}>{error}</div>}
        {result && <div className="import-result">
          <I.Check size={16} /><span>{result.videoImported ? '영상과 ' : ''}새 피드백 {result.added}개를 가져왔습니다.{result.skipped ? ` (빈 노트 ${result.skipped}개 건너뜀)` : ''}</span>
          <span className="spacer" /><a className="btn sm" href={result.reviewUrl}>리뷰 화면에서 보기</a>
        </div>}
        {result?.fpsWarning && <div className="hint" style={{ color: 'var(--warn)' }}>이 영상은 {result.fpsWarning}fps입니다. 이 앱은 30fps 기준이라 프레임 번호가 어긋날 수 있어요.</div>}
        <div className="row"><span className="spacer" />
          <button className="btn primary" disabled={busy || !ready} onClick={() => void run()}>{busy ? '가져오는 중…' : result ? '새 노트 다시 가져오기' : '가져오기'}</button></div>
      </section>}

      {payload && <details className="hint import-card"><summary>북마크 버튼을 다시 설치하려면</summary><div style={{ marginTop: 8 }}>{bookmark}</div></details>}
    </main>
  </div>;
}
