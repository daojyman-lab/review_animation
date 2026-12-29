'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import type { ProjectCard } from '@/lib/projects';
import { api, timeAgo } from '../api';
import { Modal, useAction } from '../ui';
import { Film, More, Pen, Plus, Trash, Users } from '../icons';
import { DeleteProjectDialog, ProjectNameForm } from './project-actions';
import { TopBar } from './top-bar';

export function Dashboard({ user, projects }: { user: { name: string; email: string }; projects: { owned: ProjectCard[]; invited: ProjectCard[] } }) {
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const act = useAction();

  async function create() {
    const result = await act(() => api<{ id: string }>('/api/projects', { method: 'POST', json: { name } }));
    if (result) window.location.href = `/p/${result.id}`;
  }

  return <>
    <TopBar user={user} />
    <main className="page">
      <div className="page-head">
        <div><h1>프로젝트</h1><span className="muted">내가 만든 프로젝트와 초대받은 프로젝트</span></div>
        <span className="spacer" />
        <button className="btn primary" onClick={() => setCreating(true)}><Plus size={14} />새 프로젝트</button>
      </div>
      <div className="section-title">내 프로젝트</div>
      <div className="grid-cards">
        {projects.owned.map((project) => <Card key={project.id} project={project} />)}
        <button className="card new" onClick={() => setCreating(true)}><span className="row"><Plus size={16} />새 프로젝트 만들기</span></button>
      </div>
      <div className="section-title">초대받은 프로젝트</div>
      {projects.invited.length ? <div className="grid-cards">{projects.invited.map((project) => <Card key={project.id} project={project} />)}</div>
        : <div className="card" style={{ cursor: 'default' }}><div className="empty" style={{ padding: 28 }}><Users size={22} /><span>다른 사람이 {user.email}을(를) 프로젝트에 초대하면 여기에 표시됩니다.</span></div></div>}
    </main>
    {creating && <Modal title="새 프로젝트" onClose={() => setCreating(false)}
      footer={<><button className="btn" onClick={() => setCreating(false)}>취소</button><button className="btn primary" disabled={!name.trim()} onClick={() => void create()}>만들기</button></>}>
      <label className="field"><span>프로젝트 이름</span><input className="input" autoFocus maxLength={80} value={name} onChange={(event) => setName(event.target.value)} placeholder="예: 액션 RPG 전투 모션"
        onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing && name.trim()) void create(); }} /></label>
      <span className="hint">만든 사람이 프로젝트 관리자가 됩니다. 팀원 초대와 외부 공개 범위는 프로젝트 안에서 설정합니다.</span>
    </Modal>}
  </>;
}

function Card({ project }: { project: ProjectCard }) {
  const [action, setAction] = useState<'menu' | 'rename' | 'delete' | null>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const router = useRouter();
  const close = () => { setAction(null); trigger.current?.focus(); };

  return <div className="rel" style={{ minWidth: 0 }}>
    <Link href={`/p/${project.id}`} className="card">
      <div className="card-media">
        {project.thumbs.length === 0 ? <Film size={32} /> : project.thumbs.length === 1 ? <img src={`/api/media/${project.thumbs[0]}/thumb`} alt="" />
          : <div className="mosaic">{project.thumbs.map((id) => <img key={id} src={`/api/media/${id}/thumb`} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />)}</div>}
        {!project.owned && <span className="badge pill plain pending">초대됨</span>}
      </div>
      <div className="card-body" style={{ gridTemplateColumns: 'minmax(0, 1fr)' }}>
        <h3 title={project.name} style={{ paddingRight: project.admin ? 36 : 0 }}>{project.name}</h3>
        <div className="card-meta"><span>작업 {project.workCount}개</span><span>·</span><span>{timeAgo(project.updatedAt)} 업데이트</span></div>
      </div>
    </Link>
    {project.admin && <div style={{ position: 'absolute', right: 10, bottom: 32 }}
      onBlur={(event) => { if (action === 'menu' && !event.currentTarget.contains(event.relatedTarget)) setAction(null); }}
      onKeyDown={(event) => { if (event.key === 'Escape') close(); }}>
      <button ref={trigger} className="btn ghost icon" title="프로젝트 메뉴" aria-label={`${project.name} 프로젝트 메뉴`}
        aria-expanded={action === 'menu'} onClick={() => setAction(action === 'menu' ? null : 'menu')}><More /></button>
      {action === 'menu' && <div className="menu" style={{ right: 0, bottom: 36 }}>
        <button onClick={() => setAction('rename')}><Pen size={14} />이름 바꾸기</button>
        {project.owned && <><hr /><button style={{ color: 'var(--danger)' }} onClick={() => setAction('delete')}><Trash size={14} />프로젝트 삭제</button></>}
      </div>}
    </div>}
    {action === 'rename' && <Modal title="프로젝트 이름 바꾸기" onClose={close}>
      <ProjectNameForm project={project} onCancel={close} onSaved={close} />
    </Modal>}
    {action === 'delete' && project.owned && <DeleteProjectDialog project={project} workCount={project.workCount}
      onClose={close} onDeleted={() => { setAction(null); router.refresh(); }} />}
  </div>;
}
