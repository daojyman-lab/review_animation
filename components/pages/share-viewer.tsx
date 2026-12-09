'use client';

import { useState } from 'react';
import { ReviewApp } from '../review/review-app';

type Work = { id: string; name: string; versions: number };

export function ShareViewer({ token, title, projectName, works, initialWork }: { token: string; title: string; projectName: string; works: Work[]; initialWork?: string }) {
  const [workId, setWorkId] = useState(initialWork);
  if (!workId) return <div className="empty" style={{ height: '100vh' }}><h3>공유된 작업이 없습니다</h3></div>;
  const extra = <div className="row" style={{ gap: 8, minWidth: 0 }}>
    <div style={{ display: 'grid', lineHeight: 1.2, minWidth: 0 }}>
      <b style={{ fontSize: 13, whiteSpace: 'nowrap' }}>{title}</b>
      <span className="muted" style={{ fontSize: 11 }}>{projectName}</span>
    </div>
    {works.length > 1 && <select className="select sm" style={{ width: 'auto', maxWidth: 220 }} value={workId} aria-label="작업 전환"
      onChange={(event) => { setWorkId(event.target.value); window.history.replaceState(null, '', `?work=${event.target.value}`); }}>
      {works.map((work) => <option key={work.id} value={work.id}>{work.name}{work.versions === 0 ? ' (공개 전)' : ''}</option>)}
    </select>}
    <div className="divider" />
  </div>;
  return <ReviewApp key={workId} workId={workId} shareToken={token} back={null} headerExtra={extra} />;
}
