import { tokenFrom, versionAccess } from '@/lib/access';
import { get } from '@/lib/db';
import { mediaPath, reviewName, serveFile } from '@/lib/media';

export async function GET(request: Request, { params }: { params: Promise<{ viewId: string }> }) {
  const { viewId } = await params;
  const view = get<{ version_id: string }>('SELECT version_id FROM views WHERE id = ?', viewId);
  if (!view) return new Response('Not found', { status: 404 });
  try { await versionAccess(view.version_id, tokenFrom(request)); } catch { return new Response('Forbidden', { status: 403 }); }
  if (new URL(request.url).searchParams.has('review')) {
    const copy = await serveFile(request, mediaPath(reviewName(viewId)), 'video/mp4');
    if (copy.status !== 404) return copy;
  }
  return serveFile(request, mediaPath(`${viewId}.mp4`), 'video/mp4');
}
