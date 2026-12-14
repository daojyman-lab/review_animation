'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';
import type { ProjectCard } from '@/lib/projects';
import { api } from '../api';
import { Trash } from '../icons';
import { Modal, useAction } from '../ui';

type Project = Pick<ProjectCard, 'id' | 'name'>;

export function ProjectNameForm({ project, onSaved, onCancel }: {
  project: Project; onSaved: (name: string) => void; onCancel?: () => void;
}) {
  const [value, setValue] = useState(project.name);
  const [busy, setBusy] = useState(false);
  const act = useAction();
  const router = useRouter();
  const name = value.trim();
  const disabled = busy || !name || name === project.name;

  async function save() {
    if (disabled) return;
    setBusy(true);
    const ok = await act(() => api(`/api/projects/${project.id}`, { method: 'PATCH', json: { name } }), '프로젝트 이름을 바꿨습니다.');
    setBusy(false);
    if (!ok) return;
    setValue(name);
    onSaved(name);
    router.refresh();
  }

  return <form onSubmit={(event) => { event.preventDefault(); void save(); }}>
    <label className="field">
      <span className="row">프로젝트 이름<span className="spacer" /><span className="muted">{value.length}/80</span></span>
      <input className="input" aria-label="프로젝트 이름" autoFocus={!!onCancel} value={value} maxLength={80} disabled={busy}
        onFocus={(event) => event.target.select()} onChange={(event) => setValue(event.target.value)} />
    </label>
    <div className="row" style={{ justifyContent: 'flex-end', marginTop: 12 }}>
      {onCancel && <button type="button" className="btn" disabled={busy} onClick={onCancel}>취소</button>}
      <button type="submit" className="btn primary" disabled={disabled}>{busy ? '저장 중…' : '저장'}</button>
    </div>
  </form>;
}

export function DeleteProjectDialog({ project, workCount, onClose, onDeleted }: {
  project: Project; workCount: number; onClose: () => void; onDeleted: () => void;
}) {
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const act = useAction();
  const ready = !busy && !!value && value === project.name;
  const close = () => { if (!busy) onClose(); };

  async function remove() {
    if (!ready) return;
    setBusy(true);
    const ok = await act(() => api(`/api/projects/${project.id}`, { method: 'DELETE', json: { name: value } }), '프로젝트를 삭제했습니다.');
    if (ok) onDeleted();
    else setBusy(false);
  }

  return <Modal title="프로젝트 삭제" onClose={close} footer={<>
    <button className="btn" disabled={busy} onClick={close}>취소</button>
    <button className="btn danger" disabled={!ready} onClick={() => void remove()}><Trash size={14} />{busy ? '삭제 중…' : '영구 삭제'}</button>
  </>}>
    <div style={{ overflowWrap: 'anywhere' }}>
      <b style={{ whiteSpace: 'pre-wrap' }}>{project.name}</b>
      <p style={{ margin: '8px 0', color: 'var(--text-2)' }}>
        {workCount ? `작업 ${workCount}개와 모든 버전, 피드백, 레퍼런스가 함께 삭제됩니다. ` : '프로젝트의 모든 폴더가 삭제됩니다. '}
        팀원도 접근할 수 없고 공유 링크는 더 이상 열리지 않습니다.
      </p>
      <strong className="error-text">이 작업은 되돌릴 수 없습니다.</strong>
    </div>
    <label className="field"><span>삭제하려면 위 프로젝트 이름을 그대로 입력하세요.</span>
      <input autoFocus className="input" autoComplete="off" spellCheck={false} aria-label="삭제할 프로젝트 이름"
        value={value} disabled={busy} onChange={(event) => setValue(event.target.value)} />
    </label>
  </Modal>;
}
