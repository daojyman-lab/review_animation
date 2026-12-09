import { notFound } from 'next/navigation';
import { shareAccess } from '@/lib/access';
import { all, get } from '@/lib/db';
import { ShareViewer } from '@/components/pages/share-viewer';

export const dynamic = 'force-dynamic';

export default async function SharePage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ work?: string }> }) {
  const { token } = await params;
  const { work } = await searchParams;
  const access = shareAccess(token);
  if (!access) notFound();
  const share = get<{ title: string }>('SELECT title FROM shares WHERE id = ?', access.shareId)!;
  const project = get<{ name: string }>('SELECT name FROM projects WHERE id = ?', access.projectId)!;
  const works = access.workIds.map((id) => get<{ id: string; name: string }>('SELECT id, name FROM works WHERE id = ?', id)!).filter(Boolean)
    .map((item) => ({ ...item, versions: all<{ n: number }>('SELECT number AS n FROM versions WHERE work_id = ? AND published = 1', item.id).length }));
  return <ShareViewer token={token} title={share.title} projectName={project.name} works={works} initialWork={works.find((item) => item.id === work)?.id ?? works[0]?.id} />;
}
