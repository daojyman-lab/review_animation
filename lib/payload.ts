import { all, get } from './db';
import { guestVersionIds, projectRow, settingsOf, type Access } from './access';
import { userNames } from './auth';
import type { Feedback, Reference, Segment, Trajectory, Version, View, WorkPayload, ReviewStatus } from './types';

type VersionRow = { id: string; number: number; status: string; published: number; published_at: number | null; created_at: number; created_by: string | null; work_date: string | null };
type ViewRow = { id: string; version_id: string; name: string; frame_count: number; width: number; height: number; frame_offset: number; is_primary: number; has_thumb: number; review: number };
type SegmentRow = { id: string; version_id: string; motion_id: string; merged_from: string; name: string; start_frame: number; end_frame: number; memo: string; color: number };
type FeedbackRow = { id: string; version_id: string; view_id: string | null; frame: number | null; end_frame: number | null; motion_id: string | null; parent_id: string | null; text: string; strokes: string;
  author_id: string | null; guest_name: string | null; source: string | null; image: string | null; done: number; done_version_id: string | null; created_at: number; edited_at: number | null };
type RefRow = { id: string; motion_id: string | null; version_id: string | null; frame: number | null; kind: Reference['kind']; title: string; url: string; start_sec: number | null; end_sec: number | null; embeddable: number };

const placeholders = (n: number) => Array.from({ length: n }, () => '?').join(',');

function imageOf(feedbackId: string, value: string | null): Feedback['image'] {
  if (!value) return null;
  try {
    const { x, y, w, h } = JSON.parse(value) as { x: number; y: number; w: number; h: number };
    return { src: `/api/feedback/${feedbackId}/image`, x, y, w, h };
  } catch { return null; }
}

export function folderPath(folderId: string | null): string[] {
  const names: string[] = [];
  let current = folderId;
  while (current) {
    const folder = get<{ name: string; parent_id: string | null }>('SELECT name, parent_id FROM folders WHERE id = ?', current);
    if (!folder) break;
    names.unshift(folder.name);
    current = folder.parent_id;
  }
  return names;
}

export function mapView(row: ViewRow): View {
  return { id: row.id, name: row.name, frameCount: row.frame_count, width: row.width, height: row.height, offset: row.frame_offset,
    primary: !!row.is_primary, hasThumb: !!row.has_thumb, review: row.review === 1 };
}

export function mapSegment(row: SegmentRow): Segment {
  return { id: row.id, motionId: row.motion_id, mergedFrom: JSON.parse(row.merged_from), name: row.name, start: row.start_frame,
    end: row.end_frame, memo: row.memo, color: row.color };
}

export function workPayload(workId: string, access: Access, sketchOwner: string, guestName: string | null = null): WorkPayload {
  const work = get<{ id: string; name: string; project_id: string; folder_id: string | null }>('SELECT * FROM works WHERE id = ?', workId)!;
  const project = projectRow(work.project_id)!;
  const settings = settingsOf(project);
  const guest = access.kind === 'guest';

  let versionRows = all<VersionRow>('SELECT * FROM versions WHERE work_id = ? ORDER BY number', workId);
  if (guest) {
    const allowed = new Set(guestVersionIds(workId, settings));
    versionRows = versionRows.filter((row) => allowed.has(row.id));
  }
  const versionIds = versionRows.map((row) => row.id);
  const views = versionIds.length ? all<ViewRow>(`SELECT * FROM views WHERE version_id IN (${placeholders(versionIds.length)}) ORDER BY is_primary DESC, sort, created_at`, ...versionIds) : [];
  const segments = versionIds.length ? all<SegmentRow>(`SELECT * FROM segments WHERE version_id IN (${placeholders(versionIds.length)}) ORDER BY start_frame`, ...versionIds) : [];

  const trajectories = versionIds.length ? all<{ id: string; version_id: string; view_id: string | null; name: string; color: string; source: string; points: string }>(
    `SELECT * FROM trajectories WHERE version_id IN (${placeholders(versionIds.length)}) ORDER BY created_at`, ...versionIds) : [];

  const versions: Version[] = versionRows.map((row) => {
    const own = views.filter((view) => view.version_id === row.id).map(mapView);
    const primary = own.find((view) => view.primary) ?? own[0];
    return {
      id: row.id, number: row.number, status: row.status as ReviewStatus, published: !!row.published, publishedAt: row.published_at,
      createdAt: row.created_at, createdBy: row.created_by, workDate: row.work_date ?? null, frameCount: primary?.frameCount ?? 0, views: own,
      segments: segments.filter((segment) => segment.version_id === row.id).map(mapSegment),
      trajectories: trajectories.filter((item) => item.version_id === row.id).map((item): Trajectory => ({
        id: item.id, viewId: item.view_id, name: item.name, color: item.color, source: item.source as Trajectory['source'], points: JSON.parse(item.points),
      })),
    };
  });

  // Feedback for the whole work so carried-over to-dos can link back to where they were written.
  // Guests only see feedback on versions they may open; team feedback depends on the project setting.
  const allVersionIds = guest ? versionIds : all<{ id: string }>('SELECT id FROM versions WHERE work_id = ?', workId).map((row) => row.id);
  let feedbackRows = allVersionIds.length
    ? all<FeedbackRow>(`SELECT * FROM feedback WHERE version_id IN (${placeholders(allVersionIds.length)}) ORDER BY created_at`, ...allVersionIds)
    : [];
  if (guest && !settings.showTeamFeedback) feedbackRows = feedbackRows.filter((row) => row.author_id === null && !row.source);
  const names = userNames([...new Set(feedbackRows.map((row) => row.author_id).filter((value): value is string => !!value))]);
  const viewerId = access.kind === 'member' ? access.user.id : null;
  const feedback: Feedback[] = feedbackRows.map((row) => ({
    id: row.id, versionId: row.version_id, viewId: row.view_id, frame: row.frame, endFrame: row.end_frame, motionId: row.motion_id, parentId: row.parent_id,
    text: row.text, strokes: JSON.parse(row.strokes), author: row.author_id ? names.get(row.author_id) ?? '팀원' : `${row.guest_name ?? '외부 리뷰어'}`,
    external: row.author_id === null && !row.source, source: row.source === 'syncsketch' || row.source === 'discord' ? row.source : null,
    image: imageOf(row.id, row.image),
    mine: viewerId !== null ? row.author_id === viewerId : (row.author_id === null && !row.source && !!guestName && row.guest_name === guestName),
    done: !!row.done, doneVersionId: row.done_version_id, createdAt: row.created_at, editedAt: row.edited_at,
  }));

  const sketches = versionIds.length ? all<{ id: string; view_id: string; frame: number; owner: string; stroke: string }>(
    `SELECT s.* FROM frame_sketches s JOIN views v ON v.id = s.view_id
     WHERE v.version_id IN (${placeholders(versionIds.length)}) ORDER BY s.created_at, s.rowid`, ...versionIds)
    .filter((s) => !guest || settings.showTeamFeedback || s.owner.startsWith('guest:'))
    .map((s) => ({ id: s.id, viewId: s.view_id, frame: s.frame, stroke: JSON.parse(s.stroke), mine: s.owner === sketchOwner })) : [];

  const references: Reference[] = all<RefRow>('SELECT * FROM refs WHERE work_id = ? ORDER BY sort, created_at', workId)
    // Guests only see references for the versions they can see, plus shared ones.
    .filter((row) => !row.version_id || versionIds.includes(row.version_id)).map((row) => ({
    id: row.id, motionId: row.motion_id, versionId: row.version_id, frame: row.frame, kind: row.kind, title: row.title,
    url: row.kind === 'image' || row.kind === 'video' ? `/api/refs/${row.id}/file` : row.url, start: row.start_sec, end: row.end_sec, embeddable: !!row.embeddable,
  }));

  const member = access.kind === 'member';
  return {
    project: { id: project.id, name: project.name, settings },
    work: { id: work.id, name: work.name, folderPath: folderPath(work.folder_id) },
    versions,
    feedback,
    sketches,
    references,
    permissions: {
      member,
      admin: member && access.admin,
      canUpload: member && access.canUpload,
      canComment: member || settings.allowExternalFeedback,
      canSetStatus: member,
    },
    shareToken: access.kind === 'guest' ? access.token : null,
    viewerName: member ? access.user.name : guestName,
    preferenceScope: member ? `member:${access.user.id}` : `share:${access.shareId}`,
  };
}
