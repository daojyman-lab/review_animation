import { currentUser, type User } from './auth';
import { get, all } from './db';
import { fail } from './http';
import type { ProjectSettings } from './types';

export type MemberAccess = { kind: 'member'; user: User; projectId: string; admin: boolean; canUpload: boolean };
export type GuestAccess = { kind: 'guest'; projectId: string; shareId: string; token: string; workIds: string[]; settings: ProjectSettings };
export type Access = MemberAccess | GuestAccess;

type ProjectRow = { id: string; name: string; owner_id: string; allow_external_feedback: number; allow_old_versions: number; show_team_feedback: number };

export function projectRow(projectId: string) {
  return get<ProjectRow>('SELECT * FROM projects WHERE id = ?', projectId);
}

export function settingsOf(row: ProjectRow): ProjectSettings {
  return {
    allowExternalFeedback: !!row.allow_external_feedback,
    allowOldVersions: !!row.allow_old_versions,
    showTeamFeedback: !!row.show_team_feedback,
  };
}

export function memberAccess(user: User, projectId: string): MemberAccess | null {
  const project = projectRow(projectId);
  if (!project) return null;
  if (project.owner_id === user.id) return { kind: 'member', user, projectId, admin: true, canUpload: true };
  const member = get<{ role: string; can_upload: number }>('SELECT role, can_upload FROM members WHERE project_id = ? AND email = ?', projectId, user.email);
  if (!member) return null;
  const admin = member.role === 'admin';
  return { kind: 'member', user, projectId, admin, canUpload: admin || !!member.can_upload };
}

export async function requireUser(): Promise<User> {
  return (await currentUser()) ?? fail(401, '로그인이 필요합니다.');
}

export async function requireMember(projectId: string): Promise<MemberAccess> {
  const user = await requireUser();
  return memberAccess(user, projectId) ?? fail(404, '프로젝트를 찾을 수 없습니다.');
}

export async function requireAdmin(projectId: string): Promise<MemberAccess> {
  const access = await requireMember(projectId);
  if (!access.admin) fail(403, '프로젝트 관리자만 변경할 수 있습니다.');
  return access;
}

export function shareAccess(token: string): GuestAccess | null {
  const share = get<{ id: string; project_id: string; revoked: number }>('SELECT id, project_id, revoked FROM shares WHERE token = ?', token);
  if (!share || share.revoked) return null;
  const project = projectRow(share.project_id);
  if (!project) return null;
  const workIds = all<{ work_id: string }>('SELECT work_id FROM share_works WHERE share_id = ? ORDER BY sort', share.id).map((row) => row.work_id);
  return { kind: 'guest', projectId: project.id, shareId: share.id, token, workIds, settings: settingsOf(project) };
}

/** Resolve access to a work for the current request: member session first, then share token. */
export async function workAccess(workId: string, token: string | null): Promise<Access> {
  const work = get<{ project_id: string }>('SELECT project_id FROM works WHERE id = ?', workId) ?? fail(404, '작업을 찾을 수 없습니다.');
  const user = await currentUser();
  if (user) {
    const member = memberAccess(user, work.project_id);
    if (member) return member;
  }
  if (token) {
    const guest = shareAccess(token);
    if (guest && guest.projectId === work.project_id && guest.workIds.includes(workId)) return guest;
  }
  return fail(user ? 404 : 401, '작업을 볼 수 있는 권한이 없습니다.');
}

export function tokenFrom(request: Request): string | null {
  return new URL(request.url).searchParams.get('share');
}

/** Versions a guest may open: published only, latest only unless old versions are allowed. */
export function guestVersionIds(workId: string, settings: ProjectSettings): string[] {
  const rows = all<{ id: string }>('SELECT id FROM versions WHERE work_id = ? AND published = 1 ORDER BY number DESC', workId);
  return (settings.allowOldVersions ? rows : rows.slice(0, 1)).map((row) => row.id);
}

export async function versionAccess(versionId: string, token: string | null) {
  const version = get<{ id: string; work_id: string; number: number; published: number }>('SELECT id, work_id, number, published FROM versions WHERE id = ?', versionId)
    ?? fail(404, '버전을 찾을 수 없습니다.');
  const access = await workAccess(version.work_id, token);
  if (access.kind === 'guest' && !guestVersionIds(version.work_id, access.settings).includes(version.id)) {
    fail(404, '버전을 찾을 수 없습니다.');
  }
  return { access, version };
}
