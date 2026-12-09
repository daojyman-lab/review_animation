import { redirect } from 'next/navigation';
import { currentUser } from '@/lib/auth';
import { listProjects } from '@/lib/projects';
import { Dashboard } from '@/components/pages/dashboard';

export const dynamic = 'force-dynamic';

export default async function ProjectsPage() {
  const user = await currentUser();
  if (!user) redirect('/');
  return <Dashboard user={user} projects={listProjects(user)} />;
}
