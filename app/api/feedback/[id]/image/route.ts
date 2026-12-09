import { tokenFrom, versionAccess } from '@/lib/access';
import { get } from '@/lib/db';
import { mediaPath, serveFile } from '@/lib/media';

/** An imported sketch picture (PNG with transparency) for one feedback item. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const row = get<{ version_id: string; image: string | null }>('SELECT version_id, image FROM feedback WHERE id = ?', id);
  if (!row?.image) return new Response('Not found', { status: 404 });
  try { await versionAccess(row.version_id, tokenFrom(request)); } catch { return new Response('Forbidden', { status: 403 }); }
  const { file } = JSON.parse(row.image) as { file: string };
  if (!/^fbimg_[\w-]+\.png$/.test(file)) return new Response('Not found', { status: 404 });
  return serveFile(request, mediaPath(file), 'image/png');
}
