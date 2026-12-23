import Link from 'next/link';
import { notFound } from 'next/navigation';
import { requireRole } from '@/modules/identity/guards';
import { prisma } from '@/modules/platform/prisma';
import { createPresignedDownloadUrl } from '@/modules/platform/storage';
import { isJoinWindowOpen } from '@/modules/meetings/join-window';
import { formatIstDay, formatIstTime } from '@/shared/ist';
import { PageHeader } from '@/components/ui/page-header';
import { buttonVariants } from '@/components/ui/button';
import { JoinMeetButton } from '@/components/join-meet-button';
import { ClassMaterialViewer, type ClassMaterialItem } from '@/components/class-material-viewer';

export const dynamic = 'force-dynamic';

function isOfficeFile(fileName?: string | null, mimeType?: string | null): boolean {
  const name = (fileName ?? '').toLowerCase();
  const mime = (mimeType ?? '').toLowerCase();
  return (
    /\.(ppt|pptx|doc|docx|xls|xlsx)$/i.test(name) ||
    mime.includes('presentation') ||
    mime.includes('powerpoint') ||
    mime.includes('wordprocessing') ||
    mime.includes('msword') ||
    mime.includes('spreadsheet')
  );
}

export default async function TeacherClassPrepPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const teacher = await requireRole('TEACHER');
  const { id } = await params;

  const cls = await prisma.class.findFirst({
    where: {
      id,
      OR: [{ teacherId: teacher.id }, { batch: { coTeachers: { some: { teacherId: teacher.id } } } }],
    },
    include: {
      batch: { select: { id: true, name: true } },
      materials: { orderBy: { createdAt: 'asc' } },
    },
  });

  if (!cls) notFound();

  const now = new Date();

  const items: ClassMaterialItem[] = await Promise.all(
    cls.materials.map(async (m) => {
      let officeEmbedUrl: string | null = null;
      if (m.fileKey && isOfficeFile(m.fileName, m.mimeType)) {
        try {
          const signed = await createPresignedDownloadUrl(m.fileKey, 3600);
          officeEmbedUrl = `https://view.officeapps.live.com/op/embed.aspx?src=${encodeURIComponent(signed)}`;
        } catch {
          officeEmbedUrl = null;
        }
      }
      return {
        id: m.id,
        classId: cls.id,
        title: m.title,
        notes: m.notes,
        fileName: m.fileName,
        mimeType: m.mimeType,
        sizeBytes: m.sizeBytes,
        hasFile: Boolean(m.fileKey),
        inlineUrl: m.fileKey ? `/api/classes/${cls.id}/materials/${m.id}/file` : null,
        officeEmbedUrl,
        createdAtLabel: formatIstDay(m.createdAt),
      };
    }),
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Class Prep · ${cls.batch.name}`}
        description={`${formatIstDay(cls.scheduledAt)} · ${formatIstTime(cls.scheduledAt)} IST · ${cls.durationMinutes} min${cls.topic ? ` · ${cls.topic}` : ''}`}
        action={
          <div className="flex flex-wrap items-center gap-2">
            {cls.status === 'SCHEDULED' && (
              <JoinMeetButton
                classId={cls.id}
                scheduledAtIso={cls.scheduledAt.toISOString()}
                durationMinutes={cls.durationMinutes}
                hasJoinUrl={Boolean(cls.joinUrl)}
                initialOpen={Boolean(cls.joinUrl) && isJoinWindowOpen(cls.scheduledAt, cls.durationMinutes, now)}
              />
            )}
            <Link href="/teacher/classes?tab=upcoming" className={buttonVariants({ size: 'sm', variant: 'outline' })}>
              ← Back to Classes
            </Link>
          </div>
        }
      />

      {cls.topic && (
        <div className="rounded-xl border border-primary-600/25 bg-primary-600/[0.05] px-4 py-3.5">
          <div className="text-xs font-semibold uppercase tracking-wide text-primary-700">
            Scheduled Topic to Teach
          </div>
          <div className="mt-1 text-base font-semibold text-ink">{cls.topic}</div>
        </div>
      )}

      <ClassMaterialViewer items={items} />
    </div>
  );
}
