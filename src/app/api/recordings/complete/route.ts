import { NextResponse } from 'next/server';
import { DeliveryChannel } from '@prisma/client';
import { auth } from '@/modules/identity/auth';
import { prisma } from '@/modules/platform/prisma';
import { recordAudit } from '@/modules/platform/audit';
import { deleteObject } from '@/modules/platform/storage';
import { getAppBaseUrl } from '@/modules/comms/email-template';
import { renderWaRecordingStaged } from '@/modules/comms/whatsapp-template';
import { sendPushToUser } from '@/modules/comms/push';
import { scheduleDelivery } from '@/modules/comms/delivery';
import { inngest } from '@/modules/platform/inngest';
import { isYouTubeUploadConfigured } from '@/modules/meetings/youtube-upload';
import { formatIstDay, formatIstTime } from '@/shared/ist';

export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (session.user.role !== 'TEACHER' && session.user.role !== 'ADMIN') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  let body: { classId?: string; key?: string };
  try {
    body = (await req.json()) as typeof body;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const classId = String(body.classId ?? '').trim();
  const key = String(body.key ?? '').trim();

  if (!classId || !key || !key.startsWith(`recordings-staging/${classId}/`)) {
    return NextResponse.json({ error: 'Invalid classId or staging key' }, { status: 400 });
  }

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
      scheduledAt: true,
      recordingStagingKey: true,
      batch: { select: { id: true, name: true } },
      teacher: { select: { name: true } },
    },
  });

  if (!cls) {
    return NextResponse.json({ error: 'Class not found or access denied' }, { status: 404 });
  }

  if (cls.recordingStagingKey && cls.recordingStagingKey !== key) {
    await deleteObject(cls.recordingStagingKey);
  }

  const now = new Date();
  const expiresAt = new Date(now.getTime() + 24 * 3600_000);

  await prisma.class.update({
    where: { id: cls.id },
    data: {
      recordingStatus: 'STAGED',
      recordingStagingKey: key,
      recordingStagingExpiresAt: expiresAt,
      recordingStagedById: session.user.id,
      recordingLeaseUntil: null,
      recordingAttempts: { increment: 1 },
    },
  });

  await recordAudit(
    prisma,
    session.user.id,
    'recording.staged',
    `Uploaded recording for class ${cls.id}`,
  );

  const autoYouTube = isYouTubeUploadConfigured();
  if (autoYouTube) {
    await inngest
      .send({ name: 'recording/staged', data: { classId: cls.id } })
      .catch((err) => {
        console.warn('[recordings/complete] inngest trigger failed:', err instanceof Error ? err.message : err);
      });
  }

  // Notify active admins via free Web Push (and WhatsApp only if YouTube auto-upload is not configured).
  // Emails are intentionally skipped here to preserve Resend monthly quota.
  const admins = await prisma.user.findMany({
    where: { role: 'ADMIN', isActive: true, deletedAt: null },
    select: { id: true },
  });

  const baseUrl = getAppBaseUrl();
  const whenLabel = `${formatIstDay(cls.scheduledAt)} · ${formatIstTime(cls.scheduledAt)} IST`;
  const downloadLink = `${baseUrl}/api/recordings/${cls.id}/download`;
  const adminPageLink = `${baseUrl}/admin/recordings?filter=staged`;

  for (const admin of admins) {
    // 1. Web Push (free)
    await sendPushToUser(admin.id, {
      title: autoYouTube
        ? `Recording queued: ${cls.batch.name}`
        : `Recording ready: ${cls.batch.name}`,
      body: autoYouTube
        ? `${cls.teacher.name} uploaded a video (${whenLabel}). Auto-publishing to YouTube in background.`
        : `${cls.teacher.name} uploaded a video (${whenLabel}). Publish within 24h.`,
      url: autoYouTube ? '/admin/queues?tab=recordings' : '/admin/recordings?filter=staged',
    }).catch((err) => {
      console.warn('[recordings/complete] admin push failed:', err instanceof Error ? err.message : err);
    });

    // 2. WhatsApp relay alert only when manual YouTube upload is needed
    if (!autoYouTube) {
      await scheduleDelivery(prisma, {
        dedupeKey: `staged-rec:${cls.id}:${admin.id}:${now.getTime()}`,
        channel: DeliveryChannel.WHATSAPP,
        classId: cls.id,
        userId: admin.id,
        dueAt: now,
        expiresAt,
        payload: {
          kind: 'RECORDING_STAGED',
          batchName: cls.batch.name,
          teacherName: cls.teacher.name,
          whenLabel,
          downloadUrl: downloadLink,
          adminUrl: adminPageLink,
          text: renderWaRecordingStaged({
            teacherName: cls.teacher.name,
            batchName: cls.batch.name,
            whenLabel,
            adminUrl: adminPageLink,
          }),
        },
      }).catch((err) => {
        console.warn('[recordings/complete] admin whatsapp queue failed:', err instanceof Error ? err.message : err);
      });
    }
  }

  return NextResponse.json({
    ok: true,
    autoYouTube,
    expiresAt: expiresAt.toISOString(),
    notifiedAdmins: admins.length,
  });
}
