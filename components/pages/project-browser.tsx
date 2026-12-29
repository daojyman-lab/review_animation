'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import type { FolderNode, ProjectOverview, WorkCard } from '@/lib/projects';
import { api, formatDuration, timeAgo } from '../api';
import { Avatar, Modal, StatusPill, Toggle, useAction, useToast } from '../ui';
import * as I from '../icons';
import { TopBar } from './top-bar';
import { DeleteProjectDialog, ProjectNameForm } from './project-actions';
import { IntegrationsDialog } from './integrations-dialog';

type Dialog = null | 'folder' | 'work' | 'members' | 'share' | 'settings' | 'integrations' | { rename: WorkCard } | { move: WorkCard } | { renameFolder: FolderNode };

export function ProjectBrowser({ user, initial }: { user: { name: string; email: string }; initial: ProjectOverview }) {
  const [navigation, setNavigation] = useState(false);
  const [data, setData] = useState(initial);
  const [folderId, setFolderId] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [menu, setMenu] = useState<string | null>(null);
  const [dragWork, setDragWork] = useState<string | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const act = useAction();
  const projectId = data.project.id;

  const reload = async () => setData(await api<ProjectOverview>(`/api/projects/${projectId}`));
  const childrenOf = (parent: string | null) => data.folders.filter((folder) => folder.parentId === parent);
  const pathOf = (id: string | null): FolderNode[] => {
    const result: FolderNode[] = [];
    let current = data.folders.find((folder) => folder.id === id);
    while (current) { result.unshift(current); current = data.folders.find((folder) => folder.id === current!.parentId); }
    return result;
  };
  const descendantCount = (id: string): number => data.works.filter((work) => work.folderId === id).length + childrenOf(id).reduce((sum, child) => sum + descendantCount(child.id), 0);
  const works = folderId === null ? data.works : data.works.filter((work) => work.folderId === folderId);
  const subfolders = childrenOf(folderId);
  const current = data.folders.find((folder) => folder.id === folderId);

  async function moveWork(workId: string, target: string | null) {
    await act(() => api(`/api/works/${workId}`, { method: 'PATCH', json: { folderId: target } }), '작업을 옮겼습니다.');
    await reload();
  }

  function TreeNode({ folder, depth }: { folder: FolderNode; depth: number }) {
    const kids = childrenOf(folder.id);
    const open = expanded.has(folder.id) || pathOf(folderId).some((item) => item.id === folder.id);
    return <>
      <div className={`tree-item${folderId === folder.id ? ' active' : ''}${dropTarget === folder.id ? ' drop' : ''}`} style={{ paddingLeft: 10 + depth * 14 }}
        onClick={() => setFolderId(folder.id)}
        onDragOver={(event) => { if (dragWork) { event.preventDefault(); setDropTarget(folder.id); } }}
        onDragLeave={() => setDropTarget(null)}
        onDrop={(event) => { event.preventDefault(); setDropTarget(null); if (dragWork) void moveWork(dragWork, folder.id); }}>
        <span className="twisty" onClick={(event) => { event.stopPropagation(); setExpanded((set) => { const next = new Set(set); if (next.has(folder.id)) next.delete(folder.id); else next.add(folder.id); return next; }); }}>
          {kids.length > 0 ? (open ? <I.ChevronDown size={12} /> : <I.ChevronRight size={12} />) : null}
        </span>
        <I.Folder size={15} />
        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{folder.name}</span>
        <span className="count">{descendantCount(folder.id) || ''}</span>
      </div>
      {open && kids.map((kid) => <TreeNode key={kid.id} folder={kid} depth={depth + 1} />)}
    </>;
  }

  return <div onClick={() => menu && setMenu(null)}>
    <TopBar user={user}>
      <div className="crumbs"><I.ChevronRight size={12} /><strong>{data.project.name}</strong></div>
    </TopBar>
    <div className="browser">
      {navigation && <button className="project-shade" aria-label="프로젝트 메뉴 닫기" onClick={() => setNavigation(false)} />}
      <aside id="project-menu" className={`sidebar${navigation ? ' open' : ''}`} onClick={() => setNavigation(false)}>
        <div className={`tree-item${folderId === null ? ' active' : ''}${dropTarget === 'root' ? ' drop' : ''}`} onClick={() => setFolderId(null)}
          onDragOver={(event) => { if (dragWork) { event.preventDefault(); setDropTarget('root'); } }} onDragLeave={() => setDropTarget(null)}
          onDrop={(event) => { event.preventDefault(); setDropTarget(null); if (dragWork) void moveWork(dragWork, null); }}>
          <span className="twisty" /><I.Film size={15} />모든 작업<span className="count">{data.works.length}</span>
        </div>
        <div className="side-label">폴더<span className="spacer" /><button className="btn ghost icon sm" title="새 폴더" onClick={() => setDialog('folder')}><I.Plus size={13} /></button></div>
        {childrenOf(null).map((folder) => <TreeNode key={folder.id} folder={folder} depth={0} />)}
        {data.folders.length === 0 && <span className="hint" style={{ padding: '0 10px' }}>폴더로 작업을 정리하세요. 작업 카드를 폴더로 끌어 옮길 수 있습니다.</span>}
        <span className="spacer" />
        <div className="side-label">프로젝트</div>
        <div className="tree-item" onClick={() => setDialog('members')}><span className="twisty" /><I.Users size={15} />참여자<span className="count">{data.members.length}</span></div>
        {data.me.admin && <div className="tree-item" onClick={() => setDialog('share')}><span className="twisty" /><I.Link size={15} />공유 링크<span className="count">{data.shares.filter((share) => !share.revoked).length || ''}</span></div>}
        {data.me.admin && <div className="tree-item" onClick={() => setDialog('integrations')}><span className="twisty" /><I.Chat size={15} />외부 피드백 가져오기</div>}
        {data.me.admin && <div className="tree-item" onClick={() => setDialog('settings')}><span className="twisty" /><I.Settings size={15} />설정 · 공개 범위</div>}
      </aside>
      <main className="browser-main">
        <div className="toolbar">
          <button className="btn mobile-only project-menu-button" aria-expanded={navigation} aria-controls="project-menu"
            onClick={() => setNavigation(!navigation)}><I.Folder />폴더 · 설정<I.ChevronDown size={13} /></button>
          <div className="crumbs" style={{ fontSize: 20, gap: 8 }}>
            {folderId ? <a onClick={() => setFolderId(null)} style={{ cursor: 'pointer' }}>모든 작업</a> : <h1>모든 작업</h1>}
            {pathOf(folderId).map((folder, index, list) => <span key={folder.id} className="row" style={{ gap: 8 }}><I.ChevronRight size={14} />
              {index === list.length - 1 ? <h1>{folder.name}</h1> : <a style={{ cursor: 'pointer' }} onClick={() => setFolderId(folder.id)}>{folder.name}</a>}</span>)}
          </div>
          {current && <button className="btn ghost icon sm" title="폴더 이름 바꾸기" onClick={() => setDialog({ renameFolder: current })}><I.Pen size={13} /></button>}
          <span className="spacer" />
          <button className="btn" onClick={() => setDialog('folder')}><I.Folder size={14} />새 폴더</button>
          <button className="btn primary" onClick={() => setDialog('work')}><I.Plus size={14} />새 작업</button>
        </div>
        {subfolders.length > 0 && <div className="grid-cards" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', marginBottom: 20 }}>
          {subfolders.map((folder) => <div key={folder.id} className={`card${dropTarget === folder.id ? ' drop' : ''}`} style={{ padding: '12px 14px', display: 'flex', alignItems: 'center', gap: 10 }}
            onClick={() => setFolderId(folder.id)}
            onDragOver={(event) => { if (dragWork) { event.preventDefault(); setDropTarget(folder.id); } }} onDragLeave={() => setDropTarget(null)}
            onDrop={(event) => { event.preventDefault(); setDropTarget(null); if (dragWork) void moveWork(dragWork, folder.id); }}>
            <I.Folder size={18} /><b style={{ fontSize: 13.5, flex: 1 }}>{folder.name}</b><span className="muted" style={{ fontSize: 12 }}>{descendantCount(folder.id)}</span>
          </div>)}
        </div>}
        {works.length === 0 && subfolders.length === 0 && <div className="card" style={{ cursor: 'default' }}><div className="empty">
          <I.Film size={32} /><h3>{folderId ? '이 폴더에 작업이 없습니다' : '첫 작업을 만들어 보세요'}</h3>
          <span>작업 하나에 V1, V2, V3처럼 영상 버전이 쌓입니다.</span>
          <button className="btn primary" onClick={() => setDialog('work')}><I.Plus size={14} />새 작업</button>
        </div></div>}
        <div className="grid-cards">
          {works.map((work) => <div key={work.id} className="card" draggable onDragStart={() => setDragWork(work.id)} onDragEnd={() => { setDragWork(null); setDropTarget(null); }}>
            <Link href={`/p/${projectId}/w/${work.id}`} draggable={false}>
              <div className="card-media">
                {work.latest?.thumbViewId ? <img src={`/api/media/${work.latest.thumbViewId}/thumb`} alt="" draggable={false} /> : <I.Film size={30} />}
                {work.latest && <span className="badge"><StatusPill status={work.latest.status} published={work.latest.published} /></span>}
                {work.latest && <span className="dur">V{work.latest.number} · {formatDuration(work.latest.frameCount)}</span>}
              </div>
            </Link>
            <div className="card-body">
              <div className="row">
                <Link href={`/p/${projectId}/w/${work.id}`} style={{ minWidth: 0, flex: 1 }}><h3>{work.name}</h3></Link>
                <div className="rel">
                  <button className="btn ghost icon sm" onClick={(event) => { event.stopPropagation(); setMenu(menu === work.id ? null : work.id); }} aria-label="작업 메뉴" title="작업 메뉴"><I.More /></button>
                  {menu === work.id && <div className="menu" style={{ right: 0, top: 30 }}>
                    <button onClick={() => setDialog({ rename: work })}><I.Pen size={14} />이름 바꾸기</button>
                    <button onClick={() => setDialog({ move: work })}><I.Folder size={14} />폴더로 옮기기</button>
                    <hr />
                    <button style={{ color: 'var(--danger)' }} onClick={async () => {
                      if (!confirm(`'${work.name}'과 모든 버전·피드백을 삭제할까요?`)) return;
                      await act(() => api(`/api/works/${work.id}`, { method: 'DELETE' }), '작업을 삭제했습니다.');
                      await reload();
                    }}><I.Trash size={14} />삭제</button>
                  </div>}
                </div>
              </div>
              <div className="card-meta">
                {folderId === null && work.folderId && <><span className="row" style={{ gap: 4 }}><I.Folder size={12} />{pathOf(work.folderId).map((f) => f.name).join(' / ')}</span><span>·</span></>}
                <span>{work.versionCount ? `버전 ${work.versionCount}개` : '영상 없음'}</span>
                {work.openFeedback > 0 && <><span>·</span><span style={{ color: 'var(--warn)' }}>미해결 {work.openFeedback}</span></>}
                <span className="spacer" /><span>{timeAgo(work.updatedAt)}</span>
              </div>
            </div>
          </div>)}
        </div>
      </main>
    </div>
    {dialog === 'folder' && <NameDialog title={current ? `'${current.name}' 안에 새 폴더` : '새 폴더'} label="폴더 이름" placeholder="예: 전투" onClose={() => setDialog(null)}
      onSave={async (name) => { const ok = await act(() => api(`/api/projects/${projectId}/folders`, { method: 'POST', json: { name, parentId: folderId } })); if (ok) { setDialog(null); await reload(); } }} />}
    {dialog === 'work' && <NameDialog title="새 작업" label="작업 이름" placeholder="예: 돌진 공격" hint={current ? `'${pathOf(folderId).map((f) => f.name).join(' / ')}' 폴더에 만듭니다.` : undefined} onClose={() => setDialog(null)}
      onSave={async (name) => { const result = await act(() => api<{ id: string }>(`/api/projects/${projectId}/works`, { method: 'POST', json: { name, folderId } })); if (result) window.location.href = `/p/${projectId}/w/${result.id}`; }} />}
    {dialog && typeof dialog === 'object' && 'rename' in dialog && <NameDialog title="작업 이름 바꾸기" label="작업 이름" initial={dialog.rename.name} onClose={() => setDialog(null)}
      onSave={async (name) => { const ok = await act(() => api(`/api/works/${dialog.rename.id}`, { method: 'PATCH', json: { name } })); if (ok) { setDialog(null); await reload(); } }} />}
    {dialog && typeof dialog === 'object' && 'renameFolder' in dialog && <NameDialog title="폴더 이름 바꾸기" label="폴더 이름" initial={dialog.renameFolder.name} onClose={() => setDialog(null)}
      onSave={async (name) => { const ok = await act(() => api(`/api/folders/${dialog.renameFolder.id}`, { method: 'PATCH', json: { name } })); if (ok) { setDialog(null); await reload(); } }}
      extra={<button className="btn danger" onClick={async () => {
        if (!confirm('폴더를 삭제할까요? 안에 있던 작업은 모든 작업으로 옮겨집니다.')) return;
        await act(() => api(`/api/folders/${dialog.renameFolder.id}`, { method: 'DELETE' }), '폴더를 삭제했습니다.');
        setDialog(null); setFolderId(null); await reload();
      }}>폴더 삭제</button>} />}
    {dialog && typeof dialog === 'object' && 'move' in dialog && <Modal title={`'${dialog.move.name}' 옮기기`} onClose={() => setDialog(null)}>
      <div className="check-list">
        <label onClick={async () => { await moveWork(dialog.move.id, null); setDialog(null); }}><I.Film size={14} />모든 작업 (최상위)</label>
        {data.folders.map((folder) => <label key={folder.id} onClick={async () => { await moveWork(dialog.move.id, folder.id); setDialog(null); }}>
          <I.Folder size={14} />{pathOf(folder.id).map((f) => f.name).join(' / ')}{dialog.move.folderId === folder.id && <span className="path">현재 위치</span>}</label>)}
      </div>
    </Modal>}
    {dialog === 'members' && <MembersDialog data={data} onClose={() => setDialog(null)} reload={reload} />}
    {dialog === 'share' && <ShareDialog data={data} pathOf={pathOf} onClose={() => setDialog(null)} reload={reload} />}
    {dialog === 'integrations' && <IntegrationsDialog data={data} onClose={() => setDialog(null)} reload={reload} />}
    {dialog === 'settings' && <SettingsDialog data={data} onClose={() => setDialog(null)} reload={reload}
      onRenamed={(name) => setData((prev) => ({ ...prev, project: { ...prev.project, name } }))} />}
  </div>;
}

function NameDialog({ title, label, placeholder, initial = '', hint, onClose, onSave, extra }: { title: string; label: string; placeholder?: string; initial?: string; hint?: string;
  onClose: () => void; onSave: (name: string) => Promise<void>; extra?: React.ReactNode }) {
  const [name, setName] = useState(initial);
  const [busy, setBusy] = useState(false);
  const save = async () => { if (!name.trim() || busy) return; setBusy(true); await onSave(name.trim()); setBusy(false); };
  return <Modal title={title} onClose={onClose} footer={<>{extra}<span className="spacer" /><button className="btn" onClick={onClose}>취소</button><button className="btn primary" disabled={!name.trim() || busy} onClick={() => void save()}>저장</button></>}>
    <label className="field"><span>{label}</span><input className="input" autoFocus value={name} placeholder={placeholder} onChange={(event) => setName(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') void save(); }} /></label>
    {hint && <span className="hint">{hint}</span>}
  </Modal>;
}

function MembersDialog({ data, onClose, reload }: { data: ProjectOverview; onClose: () => void; reload: () => Promise<void> }) {
  const [email, setEmail] = useState('');
  const [canUpload, setCanUpload] = useState(true);
  const act = useAction();
  const projectId = data.project.id;
  async function invite() {
    const ok = await act(() => api(`/api/projects/${projectId}/members`, { method: 'POST', json: { email, canUpload } }), `${email}을(를) 초대했습니다.`);
    if (ok) { setEmail(''); await reload(); }
  }
  async function update(member: ProjectOverview['members'][number], patch: { role?: string; canUpload?: boolean }) {
    await act(() => api(`/api/projects/${projectId}/members`, { method: 'POST', json: { email: member.email, role: patch.role ?? member.role, canUpload: patch.canUpload ?? member.canUpload } }));
    await reload();
  }
  return <Modal title="참여자" onClose={onClose} wide>
    {data.me.admin && <div style={{ display: 'grid', gap: 8 }}>
      <div className="row">
        <input className="input" placeholder="초대할 이메일" type="email" value={email} onChange={(event) => setEmail(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && email) void invite(); }} />
        <label className="row" style={{ whiteSpace: 'nowrap', fontSize: 13 }}><input type="checkbox" checked={canUpload} onChange={(event) => setCanUpload(event.target.checked)} />업로드 권한</label>
        <button className="btn primary" disabled={!email} onClick={() => void invite()}>초대</button>
      </div>
      <span className="hint">초대한 이메일로 가입하거나 로그인하면 대시보드의 &lsquo;초대받은 프로젝트&rsquo;에 표시됩니다. 이메일은 따로 발송되지 않으니 주소를 직접 알려 주세요.</span>
    </div>}
    <div>
      {data.members.map((member) => <div key={member.email} className="member-row">
        <Avatar name={member.name ?? member.email} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 600, fontSize: 13.5 }}>{member.name ?? <span className="muted">가입 전</span>}{member.owner && <span className="pill plain pending" style={{ marginLeft: 6 }}>소유자</span>}</div>
          <div className="hint">{member.email}</div>
        </div>
        {data.me.admin && !member.owner ? <>
          <label className="row" style={{ fontSize: 12.5 }}><input type="checkbox" checked={member.canUpload || member.role === 'admin'} disabled={member.role === 'admin'} onChange={(event) => void update(member, { canUpload: event.target.checked })} />업로드</label>
          <select className="select sm" style={{ width: 96 }} value={member.role} onChange={(event) => void update(member, { role: event.target.value })}>
            <option value="member">참여자</option><option value="admin">관리자</option>
          </select>
          <button className="btn ghost icon sm" title="내보내기" onClick={async () => {
            if (!confirm(`${member.email}을(를) 프로젝트에서 내보낼까요?`)) return;
            await act(() => api(`/api/projects/${projectId}/members?email=${encodeURIComponent(member.email)}`, { method: 'DELETE' }));
            await reload();
          }}><I.X size={13} /></button>
        </> : <span className="hint">{member.role === 'admin' ? '관리자' : member.canUpload ? '참여자 · 업로드' : '참여자'}</span>}
      </div>)}
    </div>
  </Modal>;
}

function ShareDialog({ data, pathOf, onClose, reload }: { data: ProjectOverview; pathOf: (id: string | null) => FolderNode[]; onClose: () => void; reload: () => Promise<void> }) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [title, setTitle] = useState('');
  const act = useAction();
  const toast = useToast();
  const projectId = data.project.id;
  const origin = typeof window === 'undefined' ? '' : window.location.origin;
  const workName = useMemo(() => new Map(data.works.map((work) => [work.id, work.name])), [data.works]);
  async function create() {
    const result = await act(() => api<{ token: string }>(`/api/projects/${projectId}/shares`, { method: 'POST', json: { title, workIds: [...selected] } }));
    if (result) {
      await navigator.clipboard?.writeText(`${origin}/s/${result.token}`).catch(() => undefined);
      toast('링크를 만들고 복사했습니다.');
      setSelected(new Set()); setTitle('');
      await reload();
    }
  }
  const s = data.project.settings;
  return <Modal title="공유 링크" onClose={onClose} wide>
    <div style={{ display: 'grid', gap: 8 }}>
      <b style={{ fontSize: 13 }}>새 링크</b>
      <div className="check-list">
        {data.works.map((work) => <label key={work.id}>
          <input type="checkbox" checked={selected.has(work.id)} onChange={(event) => setSelected((set) => { const next = new Set(set); if (event.target.checked) next.add(work.id); else next.delete(work.id); return next; })} />
          {work.name}{work.latest && !work.latest.published && work.versionCount === 1 && <span className="pill draft" style={{ marginLeft: 4 }}>공개 전</span>}
          <span className="path">{pathOf(work.folderId).map((f) => f.name).join(' / ') || '최상위'}</span>
        </label>)}
        {data.works.length === 0 && <span className="hint" style={{ padding: 8 }}>먼저 작업을 만들어 주세요.</span>}
      </div>
      <div className="row">
        <input className="input" placeholder="링크 이름 (예: 감독님 1차 리뷰)" value={title} onChange={(event) => setTitle(event.target.value)} />
        <button className="btn primary" disabled={selected.size === 0} onClick={() => void create()}>{selected.size > 1 ? `작업 ${selected.size}개 묶어 만들기` : '링크 만들기'}</button>
      </div>
      <span className="hint">외부 리뷰어는 로그인 없이 링크를 열고, 각 작업의 최신 공개 버전부터 봅니다. 현재 설정: 외부 피드백 {s.allowExternalFeedback ? '허용' : '막음'} · 이전 버전 열람 {s.allowOldVersions ? '허용' : '막음'} · 팀 피드백 {s.showTeamFeedback ? '표시' : '숨김'}</span>
    </div>
    {data.shares.length > 0 && <div style={{ display: 'grid', gap: 8 }}>
      <b style={{ fontSize: 13 }}>만든 링크</b>
      {data.shares.map((share) => <div key={share.id} className="share-row" style={{ opacity: share.revoked ? 0.55 : 1 }}>
        <div style={{ display: 'grid', gap: 6, minWidth: 0 }}>
          <div className="row"><b style={{ fontSize: 13 }}>{share.title}</b>{share.revoked && <span className="pill plain changes_requested">중지됨</span>}<span className="hint">{timeAgo(share.createdAt)}</span></div>
          <div className="share-url">{origin}/s/{share.token}</div>
          <span className="hint">{share.workIds.map((id) => workName.get(id)).filter(Boolean).join(', ')}</span>
        </div>
        <div className="row" style={{ alignItems: 'flex-start' }}>
          {!share.revoked && <button className="btn sm" onClick={async () => { await navigator.clipboard?.writeText(`${origin}/s/${share.token}`).catch(() => undefined); toast('링크를 복사했습니다.'); }}><I.Link size={12} />복사</button>}
          {!share.revoked && <a className="btn sm" href={`/s/${share.token}`} target="_blank" rel="noreferrer"><I.External size={12} />열기</a>}
          <button className="btn sm" onClick={async () => { await act(() => api(`/api/shares/${share.id}`, { method: 'PATCH', json: { revoked: !share.revoked } })); await reload(); }}>{share.revoked ? '다시 열기' : '중지'}</button>
        </div>
      </div>)}
    </div>}
  </Modal>;
}

function SettingsDialog({ data, onClose, reload, onRenamed }: {
  data: ProjectOverview; onClose: () => void; reload: () => Promise<void>; onRenamed: (name: string) => void;
}) {
  const [deleting, setDeleting] = useState(false);
  const act = useAction();
  const projectId = data.project.id;
  const s = data.project.settings;
  const set = async (patch: Record<string, unknown>) => { await act(() => api(`/api/projects/${projectId}`, { method: 'PATCH', json: patch })); await reload(); };
  const rows: [keyof typeof s, string, string][] = [
    ['allowExternalFeedback', '외부 피드백', '로그인 없이 공유된 작업에 코멘트나 스케치를 남길 수 있습니다.'],
    ['allowOldVersions', '이전 버전 열람', '공유된 작업의 이전 공개 버전을 고를 수 있습니다.'],
    ['showTeamFeedback', '팀 피드백 표시', '공개된 버전의 팀 코멘트와 스케치를 외부 리뷰어도 봅니다.'],
  ];
  if (deleting && data.me.owner) return <DeleteProjectDialog project={data.project} workCount={data.works.length}
    onClose={() => setDeleting(false)} onDeleted={() => window.location.replace('/projects')} />;

  return <Modal title="프로젝트 설정" onClose={onClose} footer={data.me.owner &&
    <button className="btn danger" onClick={() => setDeleting(true)}><I.Trash size={14} />프로젝트 삭제</button>}>
    <ProjectNameForm project={data.project} onSaved={onRenamed} />
    <div>
      <b style={{ fontSize: 13 }}>외부 공개 범위</b>
      <p className="hint" style={{ margin: '4px 0 4px' }}>어느 공유 링크로 열든 이 설정이 적용됩니다.</p>
      {rows.map(([key, title, description]) => <div key={key} className="setting-row">
        <div style={{ flex: 1 }}><b>{title}</b><span className="hint">{description}</span></div>
        <Toggle checked={s[key]} onChange={(value) => void set({ [key]: value })} label={title} />
      </div>)}
    </div>
  </Modal>;
}
