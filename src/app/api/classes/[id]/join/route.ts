import { NextResponse } from 'next/server';
import { Role } from '@prisma/client';
import { auth } from '@/modules/identity/auth';
import { prisma } from '@/modules/platform/prisma';
import { recordAudit } from '@/modules/platform/audit';
import { isJoinWindowOpen } from '@/modules/meetings/join-window';
import { ensureClassMeetLink } from '@/modules/meetings/provision';

export const dynamic = 'force-dynamic';

export async function GET(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.redirect(new URL('/login', req.url));
  }

  const { id } = await params;
  const userId = session.user.id;
  const role = session.user.role;

  const cls = await prisma.class.findUnique({
    where: { id },
    select: {
      id: true,
      teacherId: true,
      scheduledAt: true,
      durationMinutes: true,
      status: true,
      joinUrl: true,
      batch: {
        select: {
          archivedAt: true,
          teacherId: true,
          coTeachers: { select: { teacherId: true } },
          students: { select: { studentId: true } },
        },
      },
    },
  });

  if (!cls || cls.batch.archivedAt) {
    return NextResponse.json({ error: 'Class not found' }, { status: 404 });
  }

  let authorized = false;
  if (role === Role.ADMIN) {
    authorized = true;
  } else if (role === Role.TEACHER) {
    authorized =
      cls.teacherId === userId ||
      cls.batch.teacherId === userId ||
      cls.batch.coTeachers.some((ct) => ct.teacherId === userId);
  } else if (role === Role.STUDENT) {
    authorized = cls.batch.students.some((s) => s.studentId === userId);
  } else if (role === Role.GUARDIAN) {
    const studentIds = cls.batch.students.map((s) => s.studentId);
    if (studentIds.length > 0) {
      const verifiedLink = await prisma.guardianStudent.findFirst({
        where: {
          guardianId: userId,
          studentId: { in: studentIds },
          verifiedAt: { not: null },
        },
        select: { guardianId: true },
      });
      authorized = Boolean(verifiedLink);
    }
  }

  if (!authorized) {
    return NextResponse.json(
      { error: 'You are not authorized to access this class Meet link.' },
      { status: 403 },
    );
  }

  if (cls.status !== 'SCHEDULED') {
    return NextResponse.json(
      { error: 'This class is not scheduled.' },
      { status: 403 },
    );
  }

  if (role !== Role.ADMIN && !isJoinWindowOpen(cls.scheduledAt, cls.durationMinutes)) {
    return NextResponse.json(
      { error: 'Meet link opens 30 minutes before class start.' },
      { status: 403 },
    );
  }

  let joinUrl = cls.joinUrl;
  if (!joinUrl) {
    const provisioned = await ensureClassMeetLink(cls.id).catch(() => ({ joinUrl: null }));
    joinUrl = provisioned.joinUrl;
  }

  if (!joinUrl) {
    return NextResponse.json(
      { error: 'Meet link is not ready yet.' },
      { status: 404 },
    );
  }

  await recordAudit(prisma, userId, 'class.joined', `Joined class ${cls.id}`);
  return NextResponse.redirect(joinUrl, { status: 302 });
}
