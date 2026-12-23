import { NextResponse } from 'next/server';
import { auth } from '@/modules/identity/auth';
import { prisma } from '@/modules/platform/prisma';
import { createPresignedDownloadUrl } from '@/modules/platform/storage';

export async function GET(
  _req: Request,
  context: { params: Promise<{ classId: string }> },
) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { classId } = await context.params;
  const cls = await prisma.class.findFirst({
    where: {
      id: classId,
      ...(session.user.role === 'ADMIN'
        ? {}
        : {
            OR: [
              { teacherId: session.user.id },
              { batch: { coTeachers: { some: { teacherId: session.user.id } } } },
            ],
          }),
    },
    select: {
      id: true,
      recordingStagingKey: true,
      recordingStagingExpiresAt: true,
      batch: { select: { name: true } },
    },
  });

  if (!cls || !cls.recordingStagingKey) {
    return NextResponse.json({ error: 'No staged recording found for this class' }, { status: 404 });
  }

  if (cls.recordingStagingExpiresAt && cls.recordingStagingExpiresAt <= new Date()) {
    return NextResponse.json({ error: 'Staged recording has expired (24h limit)' }, { status: 410 });
  }

  const ext = cls.recordingStagingKey.split('.').pop()?.replace(/[^a-zA-Z0-9]/g, '') || 'mp4';
  const safeBatch = cls.batch.name.replace(/[^a-zA-Z0-9._-]/g, '_');
  const filename = `${safeBatch}-${cls.id.slice(-6)}.${ext}`;

  const downloadUrl = await createPresignedDownloadUrl(cls.recordingStagingKey, 3600, filename);
  return NextResponse.redirect(downloadUrl);
}
