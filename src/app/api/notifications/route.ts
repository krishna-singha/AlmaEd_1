import { NextResponse } from 'next/server';
import { auth } from '@/modules/identity/auth';
import { prisma } from '@/modules/platform/prisma';
import { formatIstDay, formatIstTime } from '@/shared/ist';

export interface AppNotification {
  id: string;
  title: string;
  body: string;
  href: string;
  tone: 'info' | 'warning' | 'danger' | 'success';
  timeLabel: string;
}

export async function GET() {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const userId = session.user.id;
  const role = session.user.role;
  const now = new Date();
  const in60m = new Date(now.getTime() + 60 * 60_000);
  const weekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60_000);
  const items: AppNotification[] = [];

  if (role === 'ADMIN') {
    const [reschedules, failedDeliveries, stagedVideos, newDemos, startingSoon] =
      await Promise.all([
        prisma.rescheduleRequest.findMany({
          where: { status: 'PENDING' },
          include: { class: { select: { batch: { select: { name: true } }, scheduledAt: true } } },
          orderBy: { createdAt: 'desc' },
          take: 4,
        }),
        prisma.delivery.count({ where: { status: 'FAILED' } }),
        prisma.class.count({ where: { recordingStagingKey: { not: null }, driveRecordingUrl: null } }),
        prisma.demoRequest.count({ where: { status: 'NEW' } }),
        prisma.class.findMany({
          where: { status: 'SCHEDULED', scheduledAt: { gte: now, lte: in60m } },
          include: { batch: { select: { id: true, name: true } } },
          orderBy: { scheduledAt: 'asc' },
          take: 3,
        }),
      ]);

    for (const c of startingSoon) {
      items.push({
        id: `soon:${c.id}`,
        title: `Class starting soon: ${c.batch.name}`,
        body: `${formatIstTime(c.scheduledAt)} IST`,
        href: `/admin/batches/${c.batch.id}`,
        tone: 'info',
        timeLabel: formatIstTime(c.scheduledAt),
      });
    }
    for (const r of reschedules) {
      items.push({
        id: `resch:${r.id}`,
        title: `Reschedule request: ${r.class.batch.name}`,
        body: `Class on ${formatIstDay(r.class.scheduledAt)}`,
        href: '/admin/reschedules',
        tone: 'warning',
        timeLabel: formatIstDay(r.createdAt),
      });
    }
    if (failedDeliveries > 0) {
      items.push({
        id: `failed-del:${failedDeliveries}`,
        title: `${failedDeliveries} failed delivery job(s)`,
        body: 'Review and retry in Jobs & Queues',
        href: '/admin/queues?tab=failed',
        tone: 'danger',
        timeLabel: 'Queue',
      });
    }
    if (stagedVideos > 0) {
      items.push({
        id: `staged:${stagedVideos}`,
        title: `${stagedVideos} staged video(s) awaiting YouTube`,
        body: 'Check upload status in Jobs & Queues',
        href: '/admin/queues?tab=recordings',
        tone: 'info',
        timeLabel: '24h staging',
      });
    }
    if (newDemos > 0) {
      items.push({
        id: `demos:${newDemos}`,
        title: `${newDemos} new demo lead(s)`,
        body: 'Follow up with prospective families',
        href: '/admin/demos',
        tone: 'info',
        timeLabel: 'Leads',
      });
    }
  } else if (role === 'TEACHER') {
    const [startingSoon, needsAttendance, readyVideos] = await Promise.all([
      prisma.class.findMany({
        where: {
          status: 'SCHEDULED',
          scheduledAt: { gte: now, lte: in60m },
          OR: [{ teacherId: userId }, { batch: { coTeachers: { some: { teacherId: userId } } } }],
        },
        include: { batch: { select: { id: true, name: true } } },
        orderBy: { scheduledAt: 'asc' },
        take: 4,
      }),
      prisma.class.findMany({
        where: {
          OR: [{ teacherId: userId }, { batch: { coTeachers: { some: { teacherId: userId } } } }],
          scheduledAt: { gte: weekAgo, lt: now },
          status: { in: ['SCHEDULED', 'COMPLETED'] },
          attendance: { none: {} },
        },
        include: { batch: { select: { name: true } } },
        orderBy: { scheduledAt: 'desc' },
        take: 4,
      }),
      prisma.class.findMany({
        where: {
          teacherId: userId,
          recordingStatus: 'PUBLISHED',
          scheduledAt: { gte: weekAgo },
        },
        include: { batch: { select: { name: true } } },
        orderBy: { scheduledAt: 'desc' },
        take: 3,
      }),
    ]);

    for (const c of startingSoon) {
      items.push({
        id: `t-soon:${c.id}`,
        title: `Upcoming class: ${c.batch.name}`,
        body: `Starts at ${formatIstTime(c.scheduledAt)} IST`,
        href: '/teacher/classes?tab=upcoming',
        tone: 'info',
        timeLabel: formatIstTime(c.scheduledAt),
      });
    }
    for (const c of needsAttendance) {
      items.push({
        id: `t-att:${c.id}`,
        title: `Mark attendance: ${c.batch.name}`,
        body: `${formatIstDay(c.scheduledAt)} · ${formatIstTime(c.scheduledAt)}`,
        href: '/teacher/classes?tab=attendance&filter=pending',
        tone: 'warning',
        timeLabel: formatIstDay(c.scheduledAt),
      });
    }
    for (const c of readyVideos) {
      items.push({
        id: `t-rec:${c.id}`,
        title: `Recording published: ${c.batch.name}`,
        body: `Class on ${formatIstDay(c.scheduledAt)} is live on YouTube`,
        href: '/teacher/recordings',
        tone: 'success',
        timeLabel: formatIstDay(c.scheduledAt),
      });
    }
  } else if (role === 'STUDENT') {
    const memberships = await prisma.batchStudent.findMany({
      where: { studentId: userId, batch: { archivedAt: null } },
      select: { batchId: true },
    });
    const batchIds = memberships.map((m) => m.batchId);

    const [startingSoon, pendingQuizzes] = await Promise.all([
      batchIds.length > 0
        ? prisma.class.findMany({
            where: { batchId: { in: batchIds }, status: 'SCHEDULED', scheduledAt: { gte: now, lte: in60m } },
            include: { batch: { select: { name: true } } },
            orderBy: { scheduledAt: 'asc' },
            take: 3,
          })
        : Promise.resolve([]),
      batchIds.length > 0
        ? prisma.quiz.findMany({
            where: { batchId: { in: batchIds }, attempts: { none: { studentId: userId } } },
            include: { batch: { select: { name: true } } },
            orderBy: { createdAt: 'desc' },
            take: 3,
          })
        : Promise.resolve([]),
    ]);

    for (const c of startingSoon) {
      items.push({
        id: `s-soon:${c.id}`,
        title: `Class starting soon: ${c.batch.name}`,
        body: `Starts at ${formatIstTime(c.scheduledAt)} IST`,
        href: '/student',
        tone: 'info',
        timeLabel: formatIstTime(c.scheduledAt),
      });
    }
    for (const q of pendingQuizzes) {
      items.push({
        id: `s-quiz:${q.id}`,
        title: `New quiz: ${q.title}`,
        body: q.batch.name,
        href: `/student/quizzes/${q.id}`,
        tone: 'warning',
        timeLabel: formatIstDay(q.createdAt),
      });
    }
  } else if (role === 'GUARDIAN') {
    const links = await prisma.guardianStudent.findMany({
      where: { guardianId: userId, verifiedAt: { not: null } },
      include: {
        student: {
          select: {
            id: true,
            name: true,
            consentsAsStudent: { where: { withdrawnAt: null, purpose: 'CLASSES' }, select: { id: true } },
            progressReports: { orderBy: { month: 'desc' }, take: 1 },
          },
        },
      },
    });

    for (const { student } of links) {
      if (student.consentsAsStudent.length === 0) {
        items.push({
          id: `g-con:${student.id}`,
          title: `Consent needed for ${student.name}`,
          body: 'Required DPDP class consent',
          href: '/guardian/consents',
          tone: 'danger',
          timeLabel: 'Action',
        });
      }
      const rep = student.progressReports[0];
      if (rep) {
        items.push({
          id: `g-rep:${student.id}:${rep.month}`,
          title: `Progress report: ${student.name}`,
          body: `Month ${rep.month}`,
          href: '/guardian/reports',
          tone: 'info',
          timeLabel: rep.month,
        });
      }
    }
  }

  return NextResponse.json({ items });
}
