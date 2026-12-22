import { prisma } from '@/modules/platform/prisma';
import { GoogleMeetProvider } from '@/modules/meetings/google-meet';

export async function ensureClassMeetLink(classId: string): Promise<{
  joinUrl: string | null;
  meetCode: string | null;
}> {
  const cls = await prisma.class.findUnique({
    where: { id: classId },
    include: {
      batch: {
        include: {
          teacher: { select: { email: true } },
          students: { include: { student: { select: { email: true } } } },
        },
      },
    },
  });

  if (!cls) return { joinUrl: null, meetCode: null };
  if (cls.joinUrl) return { joinUrl: cls.joinUrl, meetCode: cls.meetCode };

  const provider = new GoogleMeetProvider();
  const meeting = await provider.createMeeting({
    classId: cls.id,
    topic: cls.topic ?? cls.batch.name,
    startTime: cls.scheduledAt,
    durationMinutes: cls.durationMinutes,
    attendeeEmails: [
      cls.batch.teacher.email,
      ...cls.batch.students.map((s) => s.student.email),
    ],
  });

  await prisma.class.update({
    where: { id: cls.id },
    data: {
      calendarEventId: meeting.calendarEventId,
      meetCode: meeting.meetCode,
      joinUrl: meeting.joinUrl,
    },
  });

  return { joinUrl: meeting.joinUrl, meetCode: meeting.meetCode };
}
