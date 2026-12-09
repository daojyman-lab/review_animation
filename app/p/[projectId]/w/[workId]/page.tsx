import { notFound, redirect } from 'next/navigation';
import { currentUser } from '@/lib/auth';
import { memberAccess } from '@/lib/access';
import { get } from '@/lib/db';
import { ReviewApp } from '@/components/review/review-app';

export const dynamic = 'force-dynamic';

export default async function WorkPage({ params }: { params: Promise<{ projectId: string; workId: string }> }) {
  const { projectId, workId } = await params;
  const user = await currentUser();
  if (!user) redirect(`/?next=/p/${projectId}/w/${workId}`);
  if (!memberAccess(user, projectId) || !get('SELECT 1 FROM works WHERE id = ? AND project_id = ?', workId, projectId)) notFound();
  return <ReviewApp workId={workId} back={{ href: `/p/${projectId}`, label: '프로젝트로' }} />;
}
