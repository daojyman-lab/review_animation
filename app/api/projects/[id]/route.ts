import { projectRow, requireAdmin, requireMember } from '@/lib/access';
import { all, run, tx } from '@/lib/db';
import { body, fail, handler, str } from '@/lib/http';
import { removeMedia } from '@/lib/media';
import { projectOverview } from '@/lib/projects';

export const GET = handler<{ id: string }>(async (_request, { id }) => projectOverview(await requireMember(id)));

export const PATCH = handler<{ id: string }>(async (request, { id }) => {
  await requireAdmin(id);
  const input = await body<{ name?: string; allowExternalFeedback?: boolean; allowOldVersions?: boolean; showTeamFeedback?: boolean }>(request);
  if (input.name !== undefined) {
    if (typeof input.name === 'string' && input.name.trim().length > 80) fail(400, '프로젝트 이름은 80자까지 입력할 수 있습니다.');
    const name = str(input.name, '프로젝트 이름', 80);
    if (!run('UPDATE projects SET name = ? WHERE id = ?', name, id).changes) fail(404, '프로젝트를 찾을 수 없습니다.');
  }
  const flags: [keyof typeof input, string][] = [['allowExternalFeedback', 'allow_external_feedback'], ['allowOldVersions', 'allow_old_versions'], ['showTeamFeedback', 'show_team_feedback']];
  for (const [key, column] of flags) {
    if (typeof input[key] === 'boolean') run(`UPDATE projects SET ${column} = ? WHERE id = ?`, input[key] ? 1 : 0, id);
  }
});

export const DELETE = handler<{ id: string }>(async (request, { id }) => {
  const { user } = await requireAdmin(id);
  if (projectRow(id)?.owner_id !== user.id) fail(403, '프로젝트를 만든 사람만 삭제할 수 있습니다.');
  const input = await body<{ name?: string }>(request);
  const files = tx(() => {
    const project = projectRow(id) ?? fail(404, '프로젝트를 찾을 수 없습니다.');
    if (input?.name !== project.name) fail(409, '프로젝트 이름이 일치하지 않습니다. 현재 이름을 확인해 주세요.');

    // Collect filenames before cascading the project rows. Copies may share an uploaded reference.
    const views = all<{ id: string }>(
      `SELECT vw.id FROM views vw JOIN versions v ON v.id = vw.version_id
       JOIN works w ON w.id = v.work_id WHERE w.project_id = ?`, id);
    const refs = all<{ file: string; kind: string }>(
      `SELECT DISTINCT COALESCE(r.file_id, r.id) AS file, r.kind FROM refs r JOIN works w ON w.id = r.work_id
       WHERE w.project_id = ? AND r.kind IN ('image', 'video')
       EXCEPT SELECT COALESCE(r.file_id, r.id), r.kind FROM refs r JOIN works w ON w.id = r.work_id
       WHERE w.project_id <> ?`, id, id);
    const sketches = all<{ file: string }>(
      `SELECT json_extract(f.image, '$.file') AS file FROM feedback f JOIN versions v ON v.id = f.version_id
       JOIN works w ON w.id = v.work_id WHERE w.project_id = ? AND json_valid(f.image)`, id);

    // sync_imports has no foreign keys. Include feedback from links that were disconnected earlier.
    run(`DELETE FROM sync_imports WHERE link_id IN (SELECT id FROM sync_links WHERE project_id = ?)
         OR feedback_id IN (SELECT f.id FROM feedback f JOIN versions v ON v.id = f.version_id
         JOIN works w ON w.id = v.work_id WHERE w.project_id = ?)`, id, id);
    if (!run('DELETE FROM projects WHERE id = ? AND owner_id = ?', id, user.id).changes) fail(403, '삭제 권한이 없습니다.');

    return [
      ...views.flatMap(({ id }) => [`${id}.mp4`, `${id}.jpg`]),
      ...refs.map(({ file, kind }) => `${file}.${kind === 'image' ? 'img' : 'vid'}`),
      ...sketches.map(({ file }) => file).filter((file) => /^fbimg_[\w-]+\.png$/.test(file)),
    ].filter((name) => /^[\w-]+\.\w+$/.test(name));
  });

  // Only remove files once the transaction has committed.
  for (let i = 0; i < files.length; i += 64) await removeMedia(...files.slice(i, i + 64));
});
