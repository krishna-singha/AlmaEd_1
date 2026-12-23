import { NextResponse } from 'next/server';
import { prisma } from '@/modules/platform/prisma';
import { verifyCalendarFeedToken } from '@/modules/scheduling/calendar-token';
import { getCalendarDataForUser } from '@/modules/scheduling/calendar-data';
import { buildCalendarIcs } from '@/modules/scheduling/ics';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const token = searchParams.get('token') ?? '';
  const userId = verifyCalendarFeedToken(token);
  if (!userId) {
    return new NextResponse('Invalid calendar feed token', { status: 401 });
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, name: true, role: true, isActive: true, deletedAt: true },
  });
  if (!user || !user.isActive || user.deletedAt) {
    return new NextResponse('Account unavailable', { status: 404 });
  }

  const data = await getCalendarDataForUser(user.id, user.role);
  const ics = buildCalendarIcs(
    data.events.map((ev) => ({
      id: ev.id,
      title: `${ev.batchName}${ev.topic ? ` — ${ev.topic}` : ''}`,
      description: [
        `Teacher: ${ev.teacherName}`,
        ev.studentNames.length > 0 ? `Students: ${ev.studentNames.join(', ')}` : null,
        ev.joinUrl ? `Join Meet: ${ev.joinUrl}` : null,
      ]
        .filter(Boolean)
        .join('\n'),
      location: ev.joinUrl ?? 'Online (Google Meet)',
      startsAt: new Date(ev.scheduledAtIso),
      durationMinutes: ev.durationMinutes,
      cancelled: ev.status === 'CANCELLED' || ev.status === 'REMOVED',
    })),
    `AlmaEd — ${user.name}`,
  );

  return new NextResponse(ics, {
    status: 200,
    headers: {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': 'inline; filename="almaed-classes.ics"',
      'Cache-Control': 'no-store, max-age=0',
    },
  });
}
