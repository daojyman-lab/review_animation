import { all, get } from './db';
import { projectRow, settingsOf, type MemberAccess } from './access';
import type { User } from './auth';
import type { ReviewStatus } from './types';

export type ProjectCard = { id: string; name: string; owned: boolean; admin: boolean; workCount: number; updatedAt: number; thumbs: string[] };

export function listProjects(user: User): { owned: ProjectCard[]; invited: ProjectCard[] } {
  const rows = all<{ id: string; name: string; owner_id: string; role: string | null; created_at: number }>(
    `SELECT p.id, p.name, p.owner_id, m.role, p.created_at FROM projects p
     LEFT JOIN members m ON m.project_id = p.id AND m.email = ?
     WHERE p.owner_id = ? OR m.email IS NOT NULL ORDER BY p.created_at DESC`, user.email, user.id);
  const cards = rows.map((row) => {
    const workCount = get<{ n: number }>('SELECT COUNT(*) AS n FROM works WHERE project_id = ?', row.id)!.n;
    const latest = get<{ t: number | null }>('SELECT MAX(v.created_at) AS t FROM versions v JOIN works w ON w.id = v.work_id WHERE w.project_id = ?', row.id)!.t;
    const thumbs = all<{ id: string }>(
      `SELECT vw.id FROM views vw JOIN versions v ON v.id = vw.version_id JOIN works w ON w.id = v.work_id
       WHERE w.project_id = ? AND vw.is_primary = 1 AND vw.has_thumb = 1 ORDER BY v.created_at DESC LIMIT 3`, row.id).map((thumb) => thumb.id);
    const owned = row.owner_id === user.id;
    return { id: row.id, name: row.name, owned, admin: owned || row.role === 'admin', workCount, updatedAt: latest ?? row.created_at, thumbs };
  });
  return { owned: cards.filter((card) => card.owned), invited: cards.filter((card) => !card.owned) };
}

export type FolderNode = { id: string; parentId: string | null; name: string };
export type WorkCard = { id: string; name: string; folderId: string | null; latest: null | { number: number; status: ReviewStatus; published: boolean; thumbViewId: string | null; frameCount: number };
  versionCount: number; openFeedback: number; updatedAt: number };

export function projectOverview(access: MemberAccess) {
  const project = projectRow(access.projectId)!;
  const folders = all<{ id: string; parent_id: string | null; name: string }>('SELECT id, parent_id, name FROM folders WHERE project_id = ? ORDER BY name', project.id)
    .map((row): FolderNode => ({ id: row.id, parentId: row.parent_id, name: row.name }));
  const works = all<{ id: string; name: string; folder_id: string | null; created_at: number }>('SELECT id, name, folder_id, created_at FROM works WHERE project_id = ? ORDER BY name', project.id)
    .map((row): WorkCard => {
      const latest = get<{ id: string; number: number; status: ReviewStatus; published: number; created_at: number }>(
        'SELECT id, number, status, published, created_at FROM versions WHERE work_id = ? ORDER BY number DESC LIMIT 1', row.id);
      const view = latest ? get<{ id: string; has_thumb: number; frame_count: number }>('SELECT id, has_thumb, frame_count FROM views WHERE version_id = ? AND is_primary = 1', latest.id) : undefined;
      const versionCount = get<{ n: number }>('SELECT COUNT(*) AS n FROM versions WHERE work_id = ?', row.id)!.n;
      const openFeedback = get<{ n: number }>(
        'SELECT COUNT(*) AS n FROM feedback f JOIN versions v ON v.id = f.version_id WHERE v.work_id = ? AND f.parent_id IS NULL AND f.done = 0', row.id)!.n;
      return { id: row.id, name: row.name, folderId: row.folder_id, versionCount, openFeedback, updatedAt: latest?.created_at ?? row.created_at,
        latest: latest ? { number: latest.number, status: latest.status, published: !!latest.published, thumbViewId: view?.has_thumb ? view.id : null, frameCount: view?.frame_count ?? 0 } : null };
    });
  const owner = get<{ email: string; name: string }>('SELECT email, name FROM users WHERE id = ?', project.owner_id)!;
  const members = all<{ email: string; role: string; can_upload: number }>('SELECT email, role, can_upload FROM members WHERE project_id = ? ORDER BY created_at', project.id)
    .map((row) => {
      const user = get<{ name: string }>('SELECT name FROM users WHERE email = ?', row.email);
      return { email: row.email, name: user?.name ?? null, joined: !!user, role: row.role as 'admin' | 'member', canUpload: !!row.can_upload, owner: row.email === owner.email };
    });
  const shares = access.admin ? all<{ id: string; token: string; title: string; revoked: number; created_at: number }>(
    'SELECT * FROM shares WHERE project_id = ? ORDER BY created_at DESC', project.id).map((row) => ({
    id: row.id, token: row.token, title: row.title, revoked: !!row.revoked, createdAt: row.created_at,
    workIds: all<{ work_id: string }>('SELECT work_id FROM share_works WHERE share_id = ? ORDER BY sort', row.id).map((work) => work.work_id),
  })) : [];
  return {
    project: { id: project.id, name: project.name, settings: settingsOf(project) },
    me: { name: access.user.name, email: access.user.email, owner: project.owner_id === access.user.id, admin: access.admin, canUpload: access.canUpload },
    folders, works, members, shares,
  };
}

export type ProjectOverview = ReturnType<typeof projectOverview>;
