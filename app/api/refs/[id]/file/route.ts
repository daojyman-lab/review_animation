import { tokenFrom, versionAccess, workAccess } from '@/lib/access';
import { get } from '@/lib/db';
import { mediaPath, serveFile } from '@/lib/media';

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ref = get<{ work_id: string; version_id: string | null; url: string; kind: string; file: string }>('SELECT work_id, version_id, url, kind, COALESCE(file_id, id) AS file FROM refs WHERE id = ?', id);
  if (!ref || (ref.kind !== 'image' && ref.kind !== 'video')) return new Response('Not found', { status: 404 });
  try {
    if (ref.version_id) await versionAccess(ref.version_id, tokenFrom(request));
    else await workAccess(ref.work_id, tokenFrom(request));
  } catch { return new Response('Forbidden', { status: 403 }); }
  return serveFile(request, mediaPath(`${ref.file}.${ref.kind === 'video' ? 'vid' : 'img'}`), ref.url);
}
