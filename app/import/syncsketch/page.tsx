import { redirect } from 'next/navigation';
import { currentUser } from '@/lib/auth';
import { SyncSketchImport } from '@/components/pages/syncsketch-import';

export const dynamic = 'force-dynamic';

export default async function SyncSketchImportPage() {
  const user = await currentUser();
  if (!user) redirect('/?next=/import/syncsketch');
  return <SyncSketchImport user={user} />;
}
