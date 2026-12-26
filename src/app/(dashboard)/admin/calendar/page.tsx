import Link from 'next/link';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { ClassKind, ClassStatus, Role } from '@prisma/client';
import { auth } from '@/modules/identity/auth';
import { requireRole } from '@/modules/identity/guards';
import { prisma } from '@/modules/platform/prisma';
import { recordAudit } from '@/modules/platform/audit';
import { formatIstDay, formatIstTime, fromIstDateTime } from '@/shared/ist';
import { toMin } from '@/app/(dashboard)/admin/batches/[id]/availability-slots';
import { createCalendarFeedToken } from '@/modules/scheduling/calendar-token';
import { findTeacherClashes, getCalendarDataForUser } from '@/modules/scheduling/calendar-data';
import { assertStudentsAvailable, assertTeacherAvailable, scheduleClass } from '@/modules/scheduling/classes';
import {
  deleteGoogleCalendarEvent,
  updateGoogleCalendarEvent,
} from '@/modules/meetings/google-meet';
import { ScheduleCalendar } from '@/components/schedule-calendar';
import { FlashBanner } from '@/components/flash-banner';
import { GoogleCalendarCard } from '@/components/google-calendar-card';
import {
  ensureUserCalendarAutoSynced,
  getGoogleCalendarStatus,
  syncGoogleCalendarsForBatch,
} from '@/modules/meetings/google-calendar-sync';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

const inputClass =
  'h-9 rounded-md border border-line-strong bg-surface px-3 text-sm text-ink focus:border-primary-600 focus:outline-none';

function todayIstYmd(): string {
  return formatIstDay(new Date());
}

function friendlyCalendarError(err: unknown): string {
  const code = (err as { code?: string })?.code;
  if (code === '23P01') return 'Teacher already has another class scheduled at this time.';
  if (err instanceof Error) return err.message;
  return 'Could not schedule class.';
}

export default async function AdminCalendarPage({
  searchParams,
}: {
  searchParams: Promise<{
    teacherId?: string;
    status?: string;
    error?: string;
    gcal?: string;
    synced?: string;
    gcal_error?: string;
  }>;
}) {
  const session = await auth();
  if (!session?.user?.id) redirect('/login');

  const { teacherId = '', status = '', error, gcal, synced, gcal_error } = await searchParams;
  const parsedStatus = Object.values(ClassStatus).includes(status as ClassStatus)
    ? (status as ClassStatus)
    : undefined;

  const [calendarData, teachers, batches, availabilities, allLeaves, holidays, gcalStatus] = await Promise.all([
    getCalendarDataForUser(session.user.id, Role.ADMIN, {
      teacherId: teacherId || undefined,
      status: parsedStatus,
    }),
    prisma.user.findMany({
      where: { role: Role.TEACHER, isActive: true, deletedAt: null },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    }),
    prisma.batch.findMany({
      where: { archivedAt: null },
      select: {
        id: true,
        name: true,
        teacherId: true,
        durationMinutes: true,
        students: {
          select: {
            studentId: true,
            student: { select: { name: true } },
          },
        },
      },
      orderBy: { name: 'asc' },
    }),
    prisma.availability.findMany({
      select: { userId: true, role: true, weekday: true, start: true, end: true },
    }),
    prisma.leave.findMany({
      select: { userId: true, role: true, startDate: true, endDate: true },
    }),
    prisma.holiday.findMany({ orderBy: { date: 'asc' }, take: 30 }),
    getGoogleCalendarStatus(session.user.id),
  ]);

  function istHmFromDate(d: Date): string {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(d);
  }

  const upcomingScheduled = await prisma.class.findMany({
    where: { status: ClassStatus.SCHEDULED, scheduledAt: { gte: new Date() } },
    select: {
      id: true,
      teacherId: true,
      scheduledAt: true,
      durationMinutes: true,
      batch: { select: { students: { select: { studentId: true } } } },
    },
  });

  const batchOptions = batches.map((b) => {
    const teacherAvail = availabilities
      .filter((a) => a.userId === b.teacherId && a.role === Role.TEACHER)
      .map((a) => ({ weekday: a.weekday, start: a.start, end: a.end }));
    const teacherLeaves = allLeaves
      .filter((l) => l.userId === b.teacherId && l.role === Role.TEACHER)
      .map((l) => ({ startDate: l.startDate, endDate: l.endDate }));
    const teacherBooked = upcomingScheduled
      .filter((c) => c.teacherId === b.teacherId)
      .map((c) => {
        const startMin = toMin(istHmFromDate(c.scheduledAt));
        return {
          classId: c.id,
          date: formatIstDay(c.scheduledAt),
          startMin,
          endMin: startMin + c.durationMinutes,
        };
      });
    const studentSchedules = b.students.map((s) => ({
      name: s.student.name,
      availability: availabilities
        .filter((a) => a.userId === s.studentId && a.role === Role.STUDENT)
        .map((a) => ({ weekday: a.weekday, start: a.start, end: a.end })),
      leaves: allLeaves
        .filter((l) => l.userId === s.studentId && l.role === Role.STUDENT)
        .map((l) => ({ startDate: l.startDate, endDate: l.endDate })),
      bookedSlots: upcomingScheduled
        .filter((c) => c.batch.students.some((m) => m.studentId === s.studentId))
        .map((c) => {
          const startMin = toMin(istHmFromDate(c.scheduledAt));
          return {
            classId: c.id,
            date: formatIstDay(c.scheduledAt),
            startMin,
            endMin: startMin + c.durationMinutes,
          };
        }),
    }));

    return {
      id: b.id,
      name: b.name,
      durationMinutes: b.durationMinutes,
      availability: teacherAvail,
      leaves: teacherLeaves,
      bookedSlots: teacherBooked,
      studentSchedules,
    };
  });

  const baseUrl = (process.env.AUTH_URL ?? 'http://localhost:3000').replace(/\/$/, '');
  const feedUrl = `${baseUrl}/api/calendar/feed.ics?token=${encodeURIComponent(
    createCalendarFeedToken(session.user.id),
  )}`;

  if (gcalStatus.connected) {
    void ensureUserCalendarAutoSynced(session.user.id);
  }

  async function rescheduleClass(formData: FormData) {
    'use server';
    const actor = await requireRole('ADMIN');
    const id = String(formData.get('id') ?? '');
    const date = String(formData.get('date') ?? '');
    const time = String(formData.get('time') ?? '');
    if (!id || !date || !time) return;

    const scheduledAt = fromIstDateTime(date, time);
    let updated: {
      id: string;
      batchId: string;
      durationMinutes: number;
      calendarEventId: string | null;
      topic: string | null;
    } | null = null;
    let errorMsg: string | null = null;
    try {
      updated = await prisma.$transaction(async (tx) => {
        const existing = await tx.class.findUnique({
          where: { id },
          select: {
            id: true,
            teacherId: true,
            status: true,
            scheduledAt: true,
            durationMinutes: true,
            batch: { select: { students: { select: { studentId: true } } } },
          },
        });
        if (!existing) throw new Error('Class not found');
        if (existing.status !== 'SCHEDULED') throw new Error('Only scheduled classes can be moved.');
        if (existing.scheduledAt.getTime() <= Date.now()) {
          throw new Error('Past classes cannot be rescheduled.');
        }
        if (scheduledAt.getTime() <= Date.now()) {
          throw new Error('Please choose a future date and time.');
        }
        await assertTeacherAvailable(tx, existing.teacherId, scheduledAt, existing.durationMinutes);
        await assertStudentsAvailable(
          tx,
          existing.batch.students.map((s) => s.studentId),
          scheduledAt,
          existing.durationMinutes,
          existing.id,
        );
        const cls = await tx.class.update({
          where: { id },
          data: { scheduledAt, version: { increment: 1 } },
          select: { id: true, batchId: true, durationMinutes: true, calendarEventId: true, topic: true },
        });
        await tx.auditLog.create({
          data: {
            actorId: actor.id,
            kind: 'class.rescheduled',
            entityType: 'class',
            entityId: id,
            metadata: {
              fromIso: existing.scheduledAt.toISOString(),
              toIso: scheduledAt.toISOString(),
            },
            text: `Rescheduled class ${id} to ${date} ${time} IST`,
          },
        });
        return cls;
      });
    } catch (err) {
      errorMsg = friendlyCalendarError(err);
    }

    if (errorMsg) {
      redirect(`/admin/calendar?error=${encodeURIComponent(errorMsg)}`);
    }

    if (updated?.calendarEventId) {
      await updateGoogleCalendarEvent({
        calendarEventId: updated.calendarEventId,
        startsAt: scheduledAt,
        durationMinutes: updated.durationMinutes,
        summary: updated.topic ?? undefined,
      });
    }
    if (updated?.batchId) {
      void syncGoogleCalendarsForBatch(updated.batchId);
    }

    revalidatePath('/admin/calendar');
  }

  async function setClassStatus(formData: FormData) {
    'use server';
    const actor = await requireRole('ADMIN');
    const id = String(formData.get('id') ?? '');
    const nextStatus = String(formData.get('status') ?? '') as ClassStatus;
    if (!id || !Object.values(ClassStatus).includes(nextStatus)) return;

    let updated: { id: string; batchId: string; calendarEventId: string | null } | null = null;
    let errorMsg: string | null = null;
    try {
      updated = await prisma.$transaction(async (tx) => {
        const existing = await tx.class.findUnique({
          where: { id },
          select: { id: true, status: true, scheduledAt: true },
        });
        if (!existing) throw new Error('Class not found');
        if (nextStatus === 'CANCELLED') {
          if (existing.status !== 'SCHEDULED') {
            throw new Error('Only scheduled classes can be cancelled.');
          }
          if (existing.scheduledAt.getTime() <= Date.now()) {
            throw new Error('Past classes cannot be cancelled.');
          }
        }
        const cls = await tx.class.update({
          where: { id },
          data: { status: nextStatus, version: { increment: 1 } },
          select: { id: true, batchId: true, calendarEventId: true },
        });
        await recordAudit(tx, actor.id, 'class.status_changed', `Changed class ${id} to ${nextStatus}`);
        return cls;
      });
    } catch (err) {
      errorMsg = friendlyCalendarError(err);
    }

    if (errorMsg || !updated) {
      redirect(`/admin/calendar?error=${encodeURIComponent(errorMsg ?? 'Could not update class status.')}`);
    }

    if (nextStatus === 'CANCELLED' && updated.calendarEventId) {
      await deleteGoogleCalendarEvent(updated.calendarEventId);
    }
    void syncGoogleCalendarsForBatch(updated.batchId);

    revalidatePath('/admin/calendar');
  }

  async function createClass(formData: FormData) {
    'use server';
    const actor = await requireRole('ADMIN');
    const batchId = String(formData.get('batchId') ?? '');
    const date = String(formData.get('date') ?? '');
    const time = String(formData.get('time') ?? '');
    const durationRaw = Number(formData.get('durationMinutes') ?? 60);
    const durationMinutes = Number.isFinite(durationRaw) && durationRaw >= 15 ? durationRaw : 60;
    const kind = formData.get('kind') === 'TEST' ? ClassKind.TEST : ClassKind.CLASS;
    const topic = String(formData.get('topic') ?? '').trim() || undefined;
    if (!batchId || !date || !time) return;

    const scheduledAt = fromIstDateTime(date, time);
    let errorMsg: string | null = null;
    try {
      await scheduleClass({
        batchId,
        scheduledAt,
        durationMinutes,
        kind,
        topic,
        actorId: actor.id,
      });
    } catch (err) {
      errorMsg = friendlyCalendarError(err);
    }

    if (errorMsg) {
      redirect(`/admin/calendar?error=${encodeURIComponent(errorMsg)}`);
    }

    revalidatePath('/admin/calendar');
  }

  async function addHoliday(formData: FormData) {
    'use server';
    const actor = await requireRole('ADMIN');
    const date = String(formData.get('date') ?? '').trim();
    const name = String(formData.get('name') ?? '').trim();
    const cancelClasses = formData.get('cancelClasses') === 'on';
    if (!date || !name) return;

    const dayStart = fromIstDateTime(date, '00:00');
    const dayEnd = new Date(dayStart.getTime() + 24 * 60 * 60 * 1000);

    const cancelledEvents = await prisma.$transaction(async (tx) => {
      await tx.holiday.upsert({
        where: { date },
        update: { name },
        create: { date, name },
      });

      if (!cancelClasses) {
        await recordAudit(tx, actor.id, 'holiday.added', `Added holiday ${name} on ${date}`);
        return [];
      }

      const conflicting = await tx.class.findMany({
        where: {
          status: 'SCHEDULED',
          scheduledAt: { gte: dayStart, lt: dayEnd },
        },
        select: { id: true, batchId: true, calendarEventId: true },
      });

      if (conflicting.length > 0) {
        await tx.class.updateMany({
          where: { id: { in: conflicting.map((c) => c.id) } },
          data: { status: 'CANCELLED', version: { increment: 1 } },
        });
      }

      await recordAudit(
        tx,
        actor.id,
        'holiday.added',
        `Added holiday ${name} on ${date} (cancelled ${conflicting.length} scheduled classes)`,
      );
      return conflicting;
    });

    const affectedBatches = new Set<string>();
    for (const c of cancelledEvents) {
      affectedBatches.add(c.batchId);
      if (c.calendarEventId) {
        await deleteGoogleCalendarEvent(c.calendarEventId);
      }
    }
    for (const bId of affectedBatches) {
      void syncGoogleCalendarsForBatch(bId);
    }

    revalidatePath('/admin/calendar');
  }

  async function removeHoliday(formData: FormData) {
    'use server';
    await requireRole('ADMIN');
    const id = String(formData.get('id') ?? '');
    if (!id) return;
    await prisma.holiday.delete({ where: { id } });
    revalidatePath('/admin/calendar');
  }

  const todayYmd = todayIstYmd();
  const upcomingHolidays = holidays.filter((h) => h.date >= todayYmd);
  const pastHolidays = holidays.filter((h) => h.date < todayYmd);
  const clashes = findTeacherClashes(calendarData.events);

  const scheduledByDay = new Map<string, number>();
  for (const ev of calendarData.events) {
    if (ev.status !== 'SCHEDULED') continue;
    const day = formatIstDay(new Date(ev.scheduledAtIso));
    scheduledByDay.set(day, (scheduledByDay.get(day) ?? 0) + 1);
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Calendar"
        description="Interactive Day, Week, Month, and Agenda schedule with drag-and-drop move, overlap lanes, and Google Calendar sync."
      />

      <FlashBanner message={error} variant="danger" durationMs={7000} clearParams={['error']} />

      <GoogleCalendarCard
        configured={gcalStatus.configured}
        connected={gcalStatus.connected}
        email={gcalStatus.email}
        syncedCount={gcalStatus.syncedCount}
        returnTo="/admin/calendar"
        notice={
          gcal === 'connected'
            ? `Google Calendar connected${synced ? ` (${synced} classes synced)` : ''}.`
            : null
        }
        error={gcal_error ?? null}
      />

      {clashes.length > 0 && (
        <div className="rounded-xl border border-danger/30 bg-danger-soft px-4 py-3 text-xs text-danger">
          <div className="font-semibold">
            {clashes.length} teacher schedule clash{clashes.length === 1 ? '' : 'es'} in the next 30 days:
          </div>
          <ul className="mt-1 list-disc space-y-0.5 pl-4">
            {clashes.slice(0, 5).map((cl, i) => (
              <li key={i}>
                <strong>{cl.teacherName}</strong>: {cl.firstBatch} overlaps {cl.secondBatch} ({formatIstDay(new Date(cl.atIso))} · {formatIstTime(new Date(cl.atIso))})
              </li>
            ))}
          </ul>
        </div>
      )}

      <form method="GET" className="flex flex-wrap items-center gap-3">
        <select name="teacherId" defaultValue={teacherId} className={inputClass}>
          <option value="">All teachers</option>
          {teachers.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
        <select name="status" defaultValue={status} className={inputClass}>
          <option value="">All statuses</option>
          {Object.values(ClassStatus).map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <Button type="submit" size="sm">Filter</Button>
        {(teacherId || status) && (
          <Link href="/admin/calendar" className="text-xs font-medium text-ink-muted hover:underline">
            Clear
          </Link>
        )}
      </form>

      <div className="grid gap-6 xl:grid-cols-[1fr_320px] xl:items-start">
        <ScheduleCalendar
          role={Role.ADMIN}
          timeZone={calendarData.timeZone}
          events={calendarData.events}
          holidays={calendarData.holidays}
          leaves={calendarData.leaves}
          feedUrl={feedUrl}
          batches={batchOptions}
          onReschedule={rescheduleClass}
          onStatusChange={setClassStatus}
          onCreateClass={createClass}
        />

        <Card className="xl:sticky xl:top-4">
          <CardHeader className="flex flex-row items-center justify-between pb-3">
            <CardTitle className="text-base">Center holidays</CardTitle>
            <Badge variant="info">{upcomingHolidays.length} upcoming</Badge>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            <form action={addHoliday} className="space-y-2.5 rounded-lg border border-line bg-surface-muted/40 p-3">
              <div>
                <label className="block text-[11px] font-medium text-ink-muted">Date</label>
                <input name="date" type="date" required defaultValue={todayYmd} className={`mt-1 w-full ${inputClass}`} />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-ink-muted">Holiday name</label>
                <input name="name" placeholder="e.g. Republic Day" required className={`mt-1 w-full ${inputClass}`} />
              </div>
              <label className="flex items-start gap-2 text-xs text-ink-muted">
                <input type="checkbox" name="cancelClasses" className="mt-0.5" />
                <span>Cancel scheduled classes on this date</span>
              </label>
              <Button type="submit" size="sm" className="w-full">
                Add holiday
              </Button>
            </form>

            <div className="space-y-2">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-ink-subtle">
                Upcoming ({upcomingHolidays.length})
              </div>
              {upcomingHolidays.length === 0 ? (
                <p className="text-xs text-ink-muted">No upcoming holidays scheduled.</p>
              ) : (
                <div className="space-y-2">
                  {upcomingHolidays.map((h) => {
                    const conflicts = scheduledByDay.get(h.date) ?? 0;
                    const isToday = h.date === todayYmd;
                    return (
                      <div
                        key={h.id}
                        className="flex items-start justify-between gap-2 rounded-lg border border-line px-3 py-2 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-medium text-ink">{h.name}</div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-ink-subtle">
                            <span>{h.date}</span>
                            {isToday && <Badge variant="warning">Today</Badge>}
                            {conflicts > 0 && (
                              <Badge variant="danger">{conflicts} class{conflicts === 1 ? '' : 'es'} scheduled</Badge>
                            )}
                          </div>
                        </div>
                        <form action={removeHoliday}>
                          <input type="hidden" name="id" value={h.id} />
                          <button
                            type="submit"
                            aria-label={`Remove ${h.name}`}
                            className="rounded px-1.5 py-0.5 text-ink-subtle hover:bg-danger-soft hover:text-danger"
                          >
                            ✕
                          </button>
                        </form>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {pastHolidays.length > 0 && (
              <details className="border-t border-line pt-3 text-xs">
                <summary className="cursor-pointer font-medium text-ink-muted hover:text-ink">
                  Past holidays ({pastHolidays.length})
                </summary>
                <div className="mt-2 space-y-1.5">
                  {pastHolidays.map((h) => (
                    <div key={h.id} className="flex items-center justify-between text-ink-subtle">
                      <span>{h.date} · {h.name}</span>
                      <form action={removeHoliday}>
                        <input type="hidden" name="id" value={h.id} />
                        <button type="submit" className="hover:text-danger">✕</button>
                      </form>
                    </div>
                  ))}
                </div>
              </details>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
