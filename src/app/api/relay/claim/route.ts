import { NextResponse } from 'next/server';
import { DeliveryChannel } from '@prisma/client';
import { prisma } from '@/modules/platform/prisma';
import { requireEnvKey } from '@/modules/platform/env';
import { verifyHmacSha256 } from '@/shared/crypto';
import { claimPendingDeliveries } from '@/modules/comms/delivery';
import { getAppBaseUrl } from '@/modules/comms/email-template';
import { renderWaClassReminder } from '@/modules/comms/whatsapp-template';

export async function POST(request: Request) {
  const rawBody = await request.text();
  const sig = request.headers.get('x-relay-signature') ?? '';
  const secret = requireEnvKey('RELAY_SIGNING_SECRET');

  if (!verifyHmacSha256(rawBody, sig, secret)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const jobs = await claimPendingDeliveries(prisma, DeliveryChannel.WHATSAPP, 25);
  if (jobs.length === 0) return NextResponse.json({ jobs: [] });

  const userIds = Array.from(new Set(jobs.map((j) => j.userId)));
  const classIds = Array.from(new Set(jobs.map((j) => j.classId).filter((x): x is string => Boolean(x))));

  const [users, classes] = await Promise.all([
    prisma.user.findMany({
      where: { id: { in: userIds } },
      select: { id: true, name: true, phone: true, timeZone: true },
    }),
    classIds.length > 0
      ? prisma.class.findMany({
          where: { id: { in: classIds } },
          select: {
            id: true,
            scheduledAt: true,
            durationMinutes: true,
            topic: true,
            batch: { select: { name: true } },
            teacher: { select: { name: true } },
          },
        })
      : Promise.resolve([]),
  ]);

  const userMap = new Map(users.map((u) => [u.id, u]));
  const classMap = new Map(classes.map((c) => [c.id, c]));
  const baseUrl = getAppBaseUrl();

  const enriched = jobs.map((job) => {
    const user = userMap.get(job.userId);
    const payload = (job.payload && typeof job.payload === 'object' ? job.payload : {}) as {
      text?: string;
      kind?: string;
      batchName?: string;
    };
    const cls = job.classId ? classMap.get(job.classId) : undefined;
    const text =
      payload.text ??
      (cls
        ? renderWaClassReminder({
            recipientName: user?.name ?? 'Student',
            batchName: cls.batch.name,
            teacherName: cls.teacher.name,
            startsAt: cls.scheduledAt,
            durationMinutes: cls.durationMinutes,
            topic: cls.topic,
            joinUrl: `${baseUrl}/api/classes/${cls.id}/join`,
            leadLabel: payload.kind === 'night' ? 'tomorrow' : 'in 30 minutes',
            timeZone: user?.timeZone ?? 'Asia/Kolkata',
          })
        : `AlmaED update for ${payload.batchName ?? 'your class'}.`);

    return {
      ...job,
      to: user?.phone ?? null,
      recipientName: user?.name ?? null,
      text,
    };
  });

  return NextResponse.json({ jobs: enriched });
}
