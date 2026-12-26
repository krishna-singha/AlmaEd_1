import { Role, type ClassKind, type ClassStatus } from '@prisma/client';
import { prisma } from '@/modules/platform/prisma';
import { isJoinWindowOpen } from '@/modules/meetings/join-window';

export interface CalendarClassItem {
  id: string;
  batchId: string;
  batchName: string;
  teacherId: string;
  teacherName: string;
  scheduledAtIso: string;
  durationMinutes: number;
  kind: ClassKind;
  status: ClassStatus;
  rescheduled: boolean;
  rescheduleHistory: string[];
  pendingRescheduleAtIso: string | null;
  topic: string | null;
  joinUrl: string | null;
  studentNames: string[];
}

export interface CalendarHolidayItem {
  id: string;
  date: string;
  name: string;
}

export interface CalendarLeaveItem {
  id: string;
  teacherId: string;
  teacherName: string;
  startDate: string;
  endDate: string;
  note: string | null;
}

export interface CalendarData {
  timeZone: string;
  events: CalendarClassItem[];
  holidays: CalendarHolidayItem[];
  leaves: CalendarLeaveItem[];
}

export interface TeacherClash {
  teacherName: string;
  firstBatch: string;
  secondBatch: string;
  atIso: string;
}

export function findTeacherClashes(events: readonly CalendarClassItem[]): TeacherClash[] {
  const nowMs = Date.now();
  const limitMs = nowMs + 30 * 24 * 60 * 60 * 1000;
  const scheduled = events
    .filter((e) => {
      if (e.status !== 'SCHEDULED') return false;
      const ms = new Date(e.scheduledAtIso).getTime();
      return ms >= nowMs && ms <= limitMs;
    })
    .sort((a, b) => a.scheduledAtIso.localeCompare(b.scheduledAtIso));

  const byTeacher = new Map<string, CalendarClassItem[]>();
  for (const ev of scheduled) {
    const arr = byTeacher.get(ev.teacherId) ?? [];
    arr.push(ev);
    byTeacher.set(ev.teacherId, arr);
  }

  const clashes: TeacherClash[] = [];
  for (const list of byTeacher.values()) {
    for (let i = 0; i < list.length - 1; i++) {
      const a = list[i]!;
      const b = list[i + 1]!;
      const aEnd = new Date(a.scheduledAtIso).getTime() + a.durationMinutes * 60_000;
      const bStart = new Date(b.scheduledAtIso).getTime();
      if (bStart < aEnd) {
        clashes.push({
          teacherName: a.teacherName,
          firstBatch: a.batchName,
          secondBatch: b.batchName,
          atIso: b.scheduledAtIso,
        });
      }
    }
  }
  return clashes;
}

export async function getCalendarDataForUser(
  userId: string,
  role: Role,
  filters?: { teacherId?: string; status?: ClassStatus },
): Promise<CalendarData> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { timeZone: true },
  });
  const timeZone = user?.timeZone ?? 'Asia/Kolkata';

  const windowStart = new Date(Date.now() - 45 * 24 * 60 * 60 * 1000);
  const windowEnd = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000);

  let classWhere: Record<string, unknown> = {
    scheduledAt: { gte: windowStart, lte: windowEnd },
  };

  let guardianStudentIds: string[] = [];

  if (role === Role.ADMIN) {
    if (filters?.teacherId) classWhere = { ...classWhere, teacherId: filters.teacherId };
    if (filters?.status) classWhere = { ...classWhere, status: filters.status };
  } else if (role === Role.TEACHER) {
    classWhere = {
      ...classWhere,
      batch: { archivedAt: null },
      OR: [
        { teacherId: userId },
        { batch: { coTeachers: { some: { teacherId: userId } } } },
      ],
    };
  } else if (role === Role.STUDENT) {
    const memberships = await prisma.batchStudent.findMany({
      where: { studentId: userId, batch: { archivedAt: null } },
      select: { batchId: true },
    });
    classWhere = { ...classWhere, batchId: { in: memberships.map((m) => m.batchId) } };
  } else if (role === Role.GUARDIAN) {
    const links = await prisma.guardianStudent.findMany({
      where: { guardianId: userId, verifiedAt: { not: null } },
      select: { studentId: true },
    });
    guardianStudentIds = links.map((l) => l.studentId);
    const memberships =
      guardianStudentIds.length > 0
        ? await prisma.batchStudent.findMany({
            where: { studentId: { in: guardianStudentIds }, batch: { archivedAt: null } },
            select: { batchId: true },
          })
        : [];
    classWhere = { ...classWhere, batchId: { in: memberships.map((m) => m.batchId) } };
  }

  const [classes, holidays, leaves] = await Promise.all([
    prisma.class.findMany({
      where: classWhere,
      include: {
        batch: {
          select: {
            id: true,
            name: true,
            students: { select: { studentId: true, student: { select: { name: true } } } },
          },
        },
        teacher: { select: { id: true, name: true } },
        rescheduleRequests: {
          where: { status: 'PENDING' },
          orderBy: { createdAt: 'desc' },
          take: 1,
          select: { newAt: true },
        },
      },
      orderBy: { scheduledAt: 'asc' },
      take: 300,
    }),
    prisma.holiday.findMany({ orderBy: { date: 'asc' } }),
    role === Role.ADMIN || role === Role.TEACHER
      ? prisma.leave.findMany({
          where: role === Role.TEACHER ? { userId, role: Role.TEACHER } : { role: Role.TEACHER },
          include: { user: { select: { name: true } } },
          orderBy: { startDate: 'asc' },
          take: 60,
        })
      : Promise.resolve([]),
  ]);

  const rescheduledIds = classes.filter((c) => c.version > 1).map((c) => c.id);
  const historyRows =
    rescheduledIds.length > 0
      ? await prisma.auditLog.findMany({
          where: {
            kind: 'class.rescheduled',
            entityType: 'class',
            entityId: { in: rescheduledIds },
          },
          orderBy: { createdAt: 'asc' },
          select: { entityId: true, metadata: true },
        })
      : [];

  const historyByClass = new Map<string, string[]>();
  for (const row of historyRows) {
    if (!row.entityId) continue;
    const meta = row.metadata as { fromIso?: unknown } | null;
    if (typeof meta?.fromIso !== 'string' || !meta.fromIso) continue;
    const parsed = new Date(meta.fromIso);
    if (Number.isNaN(parsed.getTime())) continue;
    const iso = parsed.toISOString();
    const list = historyByClass.get(row.entityId) ?? [];
    if (!list.includes(iso)) list.push(iso);
    historyByClass.set(row.entityId, list);
  }

  return {
    timeZone,
    events: classes.map((c) => {
      const currentIso = c.scheduledAt.toISOString();
      const history = (historyByClass.get(c.id) ?? []).filter((iso) => iso !== currentIso);
      return {
        id: c.id,
        batchId: c.batch.id,
        batchName: c.batch.name,
        teacherId: c.teacher.id,
        teacherName: c.teacher.name,
        scheduledAtIso: currentIso,
        durationMinutes: c.durationMinutes,
        kind: c.kind,
        status: c.status,
        rescheduled: c.version > 1 && c.status === 'SCHEDULED',
        rescheduleHistory: history,
        pendingRescheduleAtIso: c.rescheduleRequests[0]?.newAt.toISOString() ?? null,
        topic: c.topic,
        joinUrl:
          c.joinUrl && isJoinWindowOpen(c.scheduledAt, c.durationMinutes)
            ? `/api/classes/${c.id}/join`
            : null,
        studentNames:
          role === Role.STUDENT
            ? []
            : role === Role.GUARDIAN
              ? c.batch.students
                  .filter((s) => guardianStudentIds.includes(s.studentId))
                  .map((s) => s.student.name)
              : c.batch.students.map((s) => s.student.name),
      };
    }),
    holidays: holidays.map((h) => ({ id: h.id, date: h.date, name: h.name })),
    leaves: leaves.map((l) => ({
      id: l.id,
      teacherId: l.userId,
      teacherName: l.user.name,
      startDate: l.startDate,
      endDate: l.endDate,
      note: l.note,
    })),
  };
}
