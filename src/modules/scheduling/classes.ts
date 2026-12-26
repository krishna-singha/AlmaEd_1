import { ClassKind, DeliveryChannel, Role } from '@prisma/client';
import { prisma, type DbClient } from '@/modules/platform/prisma';
import { enqueueOutboxEvent } from '@/modules/platform/outbox';
import { recordAudit } from '@/modules/platform/audit';
import { cancelClassDeliveries, scheduleDelivery } from '@/modules/comms/delivery';
import { ensureClassMeetLink } from '@/modules/meetings/provision';
import { syncGoogleCalendarsForBatch } from '@/modules/meetings/google-calendar-sync';
import { formatIstDay } from '@/shared/ist';

function hmToMinutes(hm: string): number {
  const [h, m] = hm.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

function istHm(at: Date): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(at);
}

function istWeekday(istDay: string): number {
  return new Date(`${istDay}T12:00:00+05:30`).getUTCDay();
}

export async function assertTeacherAvailable(
  db: DbClient,
  teacherId: string,
  at: Date,
  durationMinutes = 60,
): Promise<void> {
  const istDay = formatIstDay(at);
  const weekday = istWeekday(istDay);
  const [holiday, leave, totalAvailCount, dayWindows] = await Promise.all([
    db.holiday.findUnique({ where: { date: istDay }, select: { name: true } }),
    db.leave.findFirst({
      where: { userId: teacherId, role: Role.TEACHER, startDate: { lte: istDay }, endDate: { gte: istDay } },
      select: { id: true },
    }),
    db.availability.count({ where: { userId: teacherId, role: Role.TEACHER } }),
    db.availability.findMany({
      where: { userId: teacherId, role: Role.TEACHER, weekday },
      select: { start: true, end: true },
    }),
  ]);

  if (holiday) {
    throw new Error(`Cannot schedule on holiday: ${holiday.name}`);
  }
  if (leave) {
    throw new Error('Teacher is on leave for this date');
  }
  if (totalAvailCount === 0) {
    throw new Error('Teacher has not submitted availability slots yet.');
  }

  const startMin = hmToMinutes(istHm(at));
  const endMin = startMin + durationMinutes;
  const fits = dayWindows.some(
    (w) => startMin >= hmToMinutes(w.start) && endMin <= hmToMinutes(w.end),
  );
  if (!fits) {
    throw new Error("Selected time is outside the teacher's availability slots for this day.");
  }
}

export async function assertStudentsAvailable(
  db: DbClient,
  studentIds: readonly string[],
  at: Date,
  durationMinutes = 60,
  excludeClassId?: string,
): Promise<void> {
  if (studentIds.length === 0) return;
  const istDay = formatIstDay(at);
  const weekday = istWeekday(istDay);
  const startMin = hmToMinutes(istHm(at));
  const endMin = startMin + durationMinutes;
  const windowEnd = new Date(at.getTime() + durationMinutes * 60_000);
  const dayStart = new Date(at.getTime() - 12 * 3600_000);
  const dayEnd = new Date(at.getTime() + 12 * 3600_000);

  const [students, leaves, allAvail, overlappingClasses] = await Promise.all([
    db.user.findMany({
      where: { id: { in: [...studentIds] } },
      select: { id: true, name: true },
    }),
    db.leave.findMany({
      where: {
        userId: { in: [...studentIds] },
        role: Role.STUDENT,
        startDate: { lte: istDay },
        endDate: { gte: istDay },
      },
      select: { userId: true },
    }),
    db.availability.findMany({
      where: { userId: { in: [...studentIds] }, role: Role.STUDENT },
      select: { userId: true, weekday: true, start: true, end: true },
    }),
    db.class.findMany({
      where: {
        status: 'SCHEDULED',
        ...(excludeClassId ? { id: { not: excludeClassId } } : {}),
        scheduledAt: { gte: dayStart, lte: dayEnd },
        batch: { students: { some: { studentId: { in: [...studentIds] } } } },
      },
      select: {
        scheduledAt: true,
        durationMinutes: true,
        batch: { select: { students: { select: { studentId: true } } } },
      },
    }),
  ]);

  const nameMap = new Map(students.map((s) => [s.id, s.name]));
  const leaveSet = new Set(leaves.map((l) => l.userId));

  for (const sid of studentIds) {
    const name = nameMap.get(sid) ?? 'Student';
    if (leaveSet.has(sid)) {
      throw new Error(`Student ${name} is on leave for this date.`);
    }
    const mine = allAvail.filter((a) => a.userId === sid);
    if (mine.length === 0) {
      throw new Error(`Student ${name} has not submitted availability slots yet.`);
    }
    const dayWindows = mine.filter((w) => w.weekday === weekday);
    const fits = dayWindows.some(
      (w) => startMin >= hmToMinutes(w.start) && endMin <= hmToMinutes(w.end),
    );
    if (!fits) {
      throw new Error(`Selected time is outside ${name}'s availability slots for this day.`);
    }
    const hasConflict = overlappingClasses.some((c) => {
      if (!c.batch.students.some((m) => m.studentId === sid)) return false;
      const cEnd = new Date(c.scheduledAt.getTime() + c.durationMinutes * 60_000);
      return at < cEnd && windowEnd > c.scheduledAt;
    });
    if (hasConflict) {
      throw new Error(`Student ${name} already has another class scheduled at this time.`);
    }
  }
}

export async function scheduleClass(input: {
  batchId: string;
  scheduledAt: Date;
  durationMinutes?: number;
  kind?: ClassKind;
  topic?: string;
  actorId: string;
}) {
  const cls = await prisma.$transaction(async (tx) => {
    const batch = await tx.batch.findUnique({
      where: { id: input.batchId },
      include: {
        students: { select: { studentId: true } },
        coTeachers: { select: { teacherId: true } },
      },
    });
    if (!batch || batch.archivedAt) {
      throw new Error('Batch not found or archived');
    }

    const duration =
      input.durationMinutes && input.durationMinutes >= 15
        ? input.durationMinutes
        : batch.durationMinutes;

    await Promise.all([
      assertTeacherAvailable(tx, batch.teacherId, input.scheduledAt, duration),
      assertStudentsAvailable(
        tx,
        batch.students.map((s) => s.studentId),
        input.scheduledAt,
        duration,
      ),
    ]);

    // Postgres exclusion constraint `class_no_teacher_overlap` enforces zero double-bookings.
    const created = await tx.class.create({
      data: {
        batchId: batch.id,
        teacherId: batch.teacherId,
        scheduledAt: input.scheduledAt,
        durationMinutes: duration,
        kind: input.kind ?? ClassKind.CLASS,
        topic: input.topic?.trim() ?? null,
      },
      select: { id: true, scheduledAt: true },
    });

    const remindAt = new Date(created.scheduledAt.getTime() - 30 * 60_000);
    const recipients = Array.from(
      new Set([
        batch.teacherId,
        ...batch.coTeachers.map((c) => c.teacherId),
        ...batch.students.map((s) => s.studentId),
      ]),
    );
    const channels: DeliveryChannel[] = [DeliveryChannel.EMAIL, DeliveryChannel.PUSH];
    if (process.env.RELAY_SIGNING_SECRET?.trim()) {
      channels.push(DeliveryChannel.WHATSAPP);
    }

    await Promise.all(
      recipients.flatMap((userId) =>
        channels.map((channel) =>
          scheduleDelivery(tx, {
            dedupeKey: `${created.id}:${created.scheduledAt.toISOString()}:30m:${userId}:${channel}`,
            channel,
            classId: created.id,
            expectedScheduledAt: created.scheduledAt,
            userId,
            payload: { kind: '30m', classId: created.id, batchName: batch.name },
            dueAt: remindAt,
            expiresAt: created.scheduledAt,
          }),
        ),
      ),
    );

    await enqueueOutboxEvent(tx, 'class.scheduled', {
      classId: created.id,
      batchId: batch.id,
    });
    await recordAudit(
      tx,
      input.actorId,
      'class',
      `Scheduled ${input.kind === ClassKind.TEST ? 'test' : 'class'} ${created.id} for ${batch.name}`,
    );
    return created;
  }, { timeout: 20000, maxWait: 10000 });

  // Provision Google Meet link immediately (also retried via Inngest outbox if offline)
  await ensureClassMeetLink(cls.id).catch((err) => {
    console.warn('[scheduleClass] immediate Meet provisioning failed:', err instanceof Error ? err.message : err);
  });

  void syncGoogleCalendarsForBatch(input.batchId).catch((err) => {
    console.warn('[scheduleClass] calendar sync failed:', err instanceof Error ? err.message : err);
  });

  return cls;
}

export async function rescheduleClass(input: {
  classId: string;
  newAt: Date;
  actorId: string;
}) {
  const updated = await prisma.$transaction(async (tx) => {
    const existing = await tx.class.findUnique({
      where: { id: input.classId },
      select: {
        id: true,
        batchId: true,
        teacherId: true,
        status: true,
        scheduledAt: true,
        durationMinutes: true,
        batch: { select: { students: { select: { studentId: true } } } },
      },
    });
    if (!existing || existing.status !== 'SCHEDULED') {
      throw new Error('Only scheduled classes can be moved');
    }
    if (existing.scheduledAt.getTime() <= Date.now()) {
      throw new Error('Past classes cannot be rescheduled.');
    }
    if (input.newAt.getTime() <= Date.now()) {
      throw new Error('Please choose a future date and time.');
    }

    await Promise.all([
      assertTeacherAvailable(tx, existing.teacherId, input.newAt, existing.durationMinutes),
      assertStudentsAvailable(
        tx,
        existing.batch.students.map((s) => s.studentId),
        input.newAt,
        existing.durationMinutes,
        existing.id,
      ),
      cancelClassDeliveries(tx, existing.id),
    ]);

    const next = await tx.class.update({
      where: { id: existing.id },
      data: { scheduledAt: input.newAt, version: { increment: 1 } },
      select: { id: true, scheduledAt: true },
    });

    await enqueueOutboxEvent(tx, 'class.rescheduled', {
      classId: next.id,
      batchId: existing.batchId,
      scheduledAt: next.scheduledAt.toISOString(),
    });
    await tx.auditLog.create({
      data: {
        actorId: input.actorId,
        kind: 'class.rescheduled',
        entityType: 'class',
        entityId: next.id,
        metadata: {
          fromIso: existing.scheduledAt.toISOString(),
          toIso: next.scheduledAt.toISOString(),
        },
        text: `Rescheduled class ${next.id} from ${existing.scheduledAt.toISOString()} to ${next.scheduledAt.toISOString()}`,
      },
    });
    return { ...next, batchId: existing.batchId };
  }, { timeout: 20000, maxWait: 10000 });

  void syncGoogleCalendarsForBatch(updated.batchId).catch((err) => {
    console.warn('[rescheduleClass] calendar sync failed:', err instanceof Error ? err.message : err);
  });

  return { id: updated.id, scheduledAt: updated.scheduledAt };
}

export async function cancelClass(classId: string, actorId: string): Promise<void> {
  const batchId = await prisma.$transaction(async (tx) => {
    const existing = await tx.class.findUnique({
      where: { id: classId },
      select: { id: true, batchId: true, status: true, scheduledAt: true },
    });
    if (!existing || existing.status !== 'SCHEDULED') {
      throw new Error('Only scheduled classes can be cancelled.');
    }
    if (existing.scheduledAt.getTime() <= Date.now()) {
      throw new Error('Past classes cannot be cancelled.');
    }
    await cancelClassDeliveries(tx, classId);
    const updated = await tx.class.update({
      where: { id: classId },
      data: { status: 'CANCELLED' },
      select: { batchId: true },
    });
    await enqueueOutboxEvent(tx, 'class.cancelled', { classId, batchId: updated.batchId });
    await recordAudit(tx, actorId, 'class', `Cancelled class ${classId}`);
    return updated.batchId;
  }, { timeout: 20000, maxWait: 10000 });

  void syncGoogleCalendarsForBatch(batchId).catch((err) => {
    console.warn('[cancelClass] calendar sync failed:', err instanceof Error ? err.message : err);
  });
}
