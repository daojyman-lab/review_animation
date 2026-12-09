import { notFound, redirect } from 'next/navigation';
import { currentUser } from '@/lib/auth';
import { memberAccess } from '@/lib/access';
import { projectOverview } from '@/lib/projects';
import { ProjectBrowser } from '@/components/pages/project-browser';

export const dynamic = 'force-dynamic';

export default async function ProjectPage({ params }: { params: Promise<{ projectId: string }> }) {
  const { projectId } = await params;
  const user = await currentUser();
  if (!user) redirect(`/?next=/p/${projectId}`);
  const access = memberAccess(user, projectId);
  if (!access) notFound();
  return <ProjectBrowser user={user} initial={projectOverview(access)} />;
}
