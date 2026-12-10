import { redirect } from 'next/navigation';
import { currentUser } from '@/lib/auth';
import { LectureImport } from '@/components/pages/lecture-import';

export const dynamic = 'force-dynamic';

export default async function LectureImportPage({ searchParams }: { searchParams: Promise<{ id?: string }> }) {
  const { id } = await searchParams;
  const user = await currentUser();
  if (!user) redirect(`/?next=${encodeURIComponent(`/import/lecture${id ? `?id=${id}` : ''}`)}`);
  return <LectureImport user={user} stageId={id ?? ''} />;
}
