import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { CoTeacherRole, Role } from '@prisma/client';
import { requireRole } from '@/modules/identity/guards';
import { prisma } from '@/modules/platform/prisma';
import { recordAudit } from '@/modules/platform/audit';
import {
  addBatchCoTeacher,
  addBatchStudent,
  removeBatchCoTeacher,
  removeBatchStudent,
} from '@/modules/scheduling/batches';
import { cancelClass, rescheduleClass, scheduleClass } from '@/modules/scheduling/classes';
import { isPresentStatus } from '@/modules/learning/attendance';
import { decryptChatBody, parseDoubtMeta } from '@/modules/comms/doubt';
import { formatIstDay, formatIstTime, fromIstDateTime } from '@/shared/ist';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { RecordingPlayer } from '@/components/recording-player';
import { BatchClassesTable, type BatchClassRow } from './classes-table';
import { ScheduleClassForm } from './schedule-class-form';
import { ClassMaterialsManager } from '@/components/class-materials-manager';

export const dynamic = 'force-dynamic';

type TabKey = 'classes' | 'students' | 'attendance' | 'resources' | 'prep' | 'recordings' | 'quizzes' | 'doubts' | 'settings';

const TABS: Array<{ key: TabKey; label: string }> = [
  { key: 'classes', label: 'Classes' },
  { key: 'students', label: 'Students' },
  { key: 'attendance', label: 'Attendance & Feedback' },
  { key: 'resources', label: 'Student Resources' },
  { key: 'prep', label: 'Teacher Prep' },
  { key: 'recordings', label: 'Recordings & AI' },
  { key: 'quizzes', label: 'Quizzes' },
  { key: 'doubts', label: 'Doubts' },
  { key: 'settings', label: 'Settings' },
];

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;

function pickTab(raw: string | undefined): TabKey {
  if (
    raw === 'students' ||
    raw === 'attendance' ||
    raw === 'resources' ||
    raw === 'prep' ||
    raw === 'recordings' ||
    raw === 'quizzes' ||
    raw === 'doubts' ||
    raw === 'settings'
  ) {
    return raw;
  }
  return 'classes';
}

function todayIstYmd(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

function istHm(d: Date): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(d);
}

function istYmd(d: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(d);
}

function friendlyScheduleError(err: unknown): string {
  const code = (err as { code?: string })?.code;
  if (code === '23P01') return 'Teacher already has another class scheduled at this time.';
  if (err instanceof Error) return err.message;
  return 'Could not update class schedule.';
}

function tabUrl(batchId: string, tab: TabKey, params?: { ok?: string; error?: string }): string {
  const qs = new URLSearchParams({ tab });
  if (params?.ok) qs.set('ok', params.ok);
  if (params?.error) qs.set('error', params.error);
  return `/admin/batches/${batchId}?${qs.toString()}`;
}

export default async function AdminBatchDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string; ok?: string; error?: string }>;
}) {
  await requireRole('ADMIN');
  const { id } = await params;
  const sp = await searchParams;
  const activeTab = pickTab(sp.tab);

  const batch = await prisma.batch.findUnique({
    where: { id },
    include: {
      teacher: { select: { id: true, name: true, email: true } },
      students: {
        include: {
          student: { select: { id: true, name: true, email: true, phone: true } },
        },
        orderBy: { student: { name: 'asc' } },
      },
      coTeachers: {
        include: {
          teacher: { select: { id: true, name: true, email: true } },
          addedBy: { select: { name: true } },
        },
        orderBy: { teacher: { name: 'asc' } },
      },
      weeklySlots: {
        orderBy: [{ weekday: 'asc' }, { time: 'asc' }],
      },
      classes: {
        orderBy: { scheduledAt: 'desc' },
        take: 100,
        include: {
          attendance: {
            select: { studentId: true, status: true, markedAt: true },
          },
          note: {
            select: { covered: true, homework: true, familyNote: true, updatedAt: true },
          },
          feedback: {
            include: {
              student: { select: { id: true, name: true } },
            },
            orderBy: { createdAt: 'desc' },
          },
          materials: {
            select: { id: true, title: true, notes: true, fileName: true, fileKey: true },
            orderBy: { createdAt: 'asc' },
          },
          transcript: {
            select: { status: true, analysis: true },
          },
        },
      },
      resources: {
        orderBy: { createdAt: 'desc' },
        include: {
          uploadedBy: { select: { name: true } },
        },
      },
      quizzes: {
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          title: true,
          questions: true,
          createdAt: true,
          _count: { select: { attempts: true } },
        },
      },
      doubtMessages: {
        orderBy: { createdAt: 'desc' },
        take: 100,
        include: {
          student: { select: { id: true, name: true } },
          sender: { select: { id: true, name: true, role: true } },
        },
      },
    },
  });

  if (!batch) notFound();

  const recordedOrAiClasses = batch.classes.filter(
    (c) =>
      Boolean(c.driveRecordingUrl) ||
      Boolean(c.recordingStagingKey) ||
      c.transcript?.status === 'READY',
  );
  const markedDoubts = batch.doubtMessages.filter((m) => {
    const meta = parseDoubtMeta(m.aiCheck);
    return meta.isDoubt === true && !meta.deleted;
  });

  const enrolledIds = batch.students.map((s) => s.studentId);
  const coTeacherIds = batch.coTeachers.map((c) => c.teacherId);
  const batchTimeZone = batch.timeZone;
  const primaryTeacherId = batch.teacherId;

  const todayYmd = todayIstYmd();

  const [
    allTeachers,
    availableStudents,
    teacherAvailability,
    teacherLeaves,
    holidays,
    teacherBooked,
    studentAvailRows,
    studentLeaveRows,
    studentBookedRows,
  ] = await Promise.all([
      prisma.user.findMany({
        where: { role: Role.TEACHER, isActive: true, deletedAt: null },
        orderBy: { name: 'asc' },
        select: { id: true, name: true, email: true },
      }),
      prisma.user.findMany({
        where: {
          role: Role.STUDENT,
          isActive: true,
          deletedAt: null,
          id: { notIn: enrolledIds.length > 0 ? enrolledIds : ['__none__'] },
        },
        orderBy: { name: 'asc' },
        select: { id: true, name: true, email: true },
      }),
      prisma.availability.findMany({
        where: { userId: batch.teacherId, role: Role.TEACHER },
        select: { weekday: true, start: true, end: true },
      }),
      prisma.leave.findMany({
        where: { userId: batch.teacherId, role: Role.TEACHER, endDate: { gte: todayYmd } },
        select: { startDate: true, endDate: true },
      }),
      prisma.holiday.findMany({
        where: { date: { gte: todayYmd } },
        select: { date: true, name: true },
      }),
      prisma.class.findMany({
        where: {
          teacherId: batch.teacherId,
          status: 'SCHEDULED',
          scheduledAt: { gte: fromIstDateTime(todayYmd, '00:00') },
        },
        select: { id: true, scheduledAt: true, durationMinutes: true },
      }),
      enrolledIds.length > 0
        ? prisma.availability.findMany({
            where: { userId: { in: enrolledIds }, role: Role.STUDENT },
            select: { userId: true, weekday: true, start: true, end: true },
          })
        : Promise.resolve([]),
      enrolledIds.length > 0
        ? prisma.leave.findMany({
            where: { userId: { in: enrolledIds }, role: Role.STUDENT, endDate: { gte: todayYmd } },
            select: { userId: true, startDate: true, endDate: true },
          })
        : Promise.resolve([]),
      enrolledIds.length > 0
        ? prisma.class.findMany({
            where: {
              status: 'SCHEDULED',
              scheduledAt: { gte: fromIstDateTime(todayYmd, '00:00') },
              batch: { students: { some: { studentId: { in: enrolledIds } } } },
            },
            select: {
              id: true,
              scheduledAt: true,
              durationMinutes: true,
              batch: { select: { students: { select: { studentId: true } } } },
            },
          })
        : Promise.resolve([]),
    ]);

  const bookedSlots = teacherBooked.map((c) => {
    const hm = istHm(c.scheduledAt);
    const [h, m] = hm.split(':').map(Number);
    const startMin = (h ?? 0) * 60 + (m ?? 0);
    return {
      classId: c.id,
      date: istYmd(c.scheduledAt),
      startMin,
      endMin: startMin + c.durationMinutes,
    };
  });

  const studentSchedules = batch.students.map((m) => {
    const sid = m.student.id;
    return {
      name: m.student.name,
      availability: studentAvailRows
        .filter((r) => r.userId === sid)
        .map((r) => ({ weekday: r.weekday, start: r.start, end: r.end })),
      leaves: studentLeaveRows
        .filter((r) => r.userId === sid)
        .map((r) => ({ startDate: r.startDate, endDate: r.endDate })),
      bookedSlots: studentBookedRows
        .filter((c) => c.batch.students.some((bs) => bs.studentId === sid))
        .map((c) => {
          const hm = istHm(c.scheduledAt);
          const [h, min] = hm.split(':').map(Number);
          const startMin = (h ?? 0) * 60 + (min ?? 0);
          return {
            classId: c.id,
            date: istYmd(c.scheduledAt),
            startMin,
            endMin: startMin + c.durationMinutes,
          };
        }),
    };
  });

  const availableCoTeachers = allTeachers.filter(
    (t) => t.id !== batch.teacherId && !coTeacherIds.includes(t.id),
  );

  // --- Server Actions ---

  async function addClassAction(formData: FormData) {
    'use server';
    const admin = await requireRole('ADMIN');
    const date = String(formData.get('date') ?? '');
    const time = String(formData.get('time') ?? '');
    const kind = formData.get('kind') === 'TEST' ? 'TEST' : 'CLASS';
    const topic = String(formData.get('topic') ?? '').trim() || undefined;
    if (!date || !time) {
      redirect(tabUrl(id, 'classes', { error: 'Date and time are required.' }));
    }
    let errorMsg: string | null = null;
    try {
      await scheduleClass({
        batchId: id,
        scheduledAt: fromIstDateTime(date, time),
        kind,
        topic,
        actorId: admin.id,
      });
    } catch (err) {
      errorMsg = friendlyScheduleError(err);
    }
    if (errorMsg) redirect(tabUrl(id, 'classes', { error: errorMsg }));
    revalidatePath(`/admin/batches/${id}`);
    redirect(tabUrl(id, 'classes', { ok: kind === 'TEST' ? 'Test scheduled.' : 'Class scheduled.' }));
  }

  async function rescheduleClassAction(formData: FormData) {
    'use server';
    const admin = await requireRole('ADMIN');
    const classId = String(formData.get('classId') ?? '');
    const date = String(formData.get('date') ?? '');
    const time = String(formData.get('time') ?? '');
    if (!classId || !date || !time) {
      redirect(tabUrl(id, 'classes', { error: 'Date and time are required to reschedule.' }));
    }
    let errorMsg: string | null = null;
    try {
      await rescheduleClass({
        classId,
        newAt: fromIstDateTime(date, time),
        actorId: admin.id,
      });
    } catch (err) {
      errorMsg = friendlyScheduleError(err);
    }
    if (errorMsg) redirect(tabUrl(id, 'classes', { error: errorMsg }));
    revalidatePath(`/admin/batches/${id}`);
    redirect(tabUrl(id, 'classes', { ok: 'Class rescheduled.' }));
  }

  async function cancelClassAction(formData: FormData) {
    'use server';
    const admin = await requireRole('ADMIN');
    const classId = String(formData.get('classId') ?? '');
    if (!classId) return;
    let errorMsg: string | null = null;
    try {
      await cancelClass(classId, admin.id);
    } catch (err) {
      errorMsg = friendlyScheduleError(err);
    }
    if (errorMsg) redirect(tabUrl(id, 'classes', { error: errorMsg }));
    revalidatePath(`/admin/batches/${id}`);
    redirect(tabUrl(id, 'classes', { ok: 'Class cancelled.' }));
  }

  async function updateClassTopicAction(formData: FormData) {
    'use server';
    const admin = await requireRole('ADMIN');
    const classId = String(formData.get('classId') ?? '').trim();
    const topic = String(formData.get('topic') ?? '').trim() || null;
    if (!classId) return;
    await prisma.class.updateMany({
      where: { id: classId, batchId: id },
      data: { topic },
    });
    await recordAudit(prisma, admin.id, 'class.topic_updated', `Updated topic for class ${classId}`);
    revalidatePath(`/admin/batches/${id}`);
    revalidatePath('/teacher');
    revalidatePath('/teacher/classes');
    redirect(tabUrl(id, 'classes', { ok: 'Class topic updated.' }));
  }

  async function addStudentAction(formData: FormData) {
    'use server';
    const admin = await requireRole('ADMIN');
    const studentId = String(formData.get('studentId') ?? '');
    if (!studentId) {
      redirect(tabUrl(id, 'students', { error: 'Please select a student.' }));
    }
    await addBatchStudent({ batchId: id, studentId, actorId: admin.id });
    revalidatePath(`/admin/batches/${id}`);
    redirect(tabUrl(id, 'students', { ok: 'Student added to batch.' }));
  }

  async function removeStudentAction(formData: FormData) {
    'use server';
    const admin = await requireRole('ADMIN');
    const studentId = String(formData.get('studentId') ?? '');
    if (!studentId) return;
    await removeBatchStudent({ batchId: id, studentId, actorId: admin.id });
    revalidatePath(`/admin/batches/${id}`);
    redirect(tabUrl(id, 'students', { ok: 'Student removed from batch.' }));
  }

  async function updateBatchSettingsAction(formData: FormData) {
    'use server';
    const admin = await requireRole('ADMIN');
    const name = String(formData.get('name') ?? '').trim();
    const teacherId = String(formData.get('teacherId') ?? '').trim();
    const durationRaw = Number(formData.get('durationMinutes') ?? 60);
    const durationMinutes = Number.isFinite(durationRaw)
      ? Math.min(240, Math.max(15, Math.round(durationRaw)))
      : 60;
    const timeZone = String(formData.get('timeZone') ?? 'Asia/Kolkata').trim() || 'Asia/Kolkata';
    const scheduleNote = String(formData.get('scheduleNote') ?? '').trim() || null;
    const driveLink = String(formData.get('driveLink') ?? '').trim() || null;
    const waReminders = formData.get('waReminders') === 'on';

    if (!name || !teacherId) {
      redirect(tabUrl(id, 'settings', { error: 'Batch name and primary teacher are required.' }));
    }

    await prisma.batch.update({
      where: { id },
      data: {
        name,
        teacherId,
        durationMinutes,
        timeZone,
        scheduleNote,
        driveLink,
        waReminders,
      },
    });
    await recordAudit(prisma, admin.id, 'BATCH_UPDATED', `Updated settings for batch ${id} (${name})`);
    revalidatePath(`/admin/batches/${id}`);
    revalidatePath('/admin/batches');
    redirect(tabUrl(id, 'settings', { ok: 'Batch settings saved.' }));
  }

  async function addWeeklySlotAction(formData: FormData) {
    'use server';
    const admin = await requireRole('ADMIN');
    const weekday = Number(formData.get('weekday'));
    const time = String(formData.get('time') ?? '').trim();
    if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6 || !/^\d{2}:\d{2}$/.test(time)) {
      redirect(tabUrl(id, 'settings', { error: 'Valid weekday and HH:MM time are required.' }));
    }
    await prisma.weeklySlot.upsert({
      where: { batchId_weekday_time: { batchId: id, weekday, time } },
      update: {},
      create: { batchId: id, weekday, time, timeZone: batchTimeZone },
    });
    await recordAudit(prisma, admin.id, 'WEEKLY_SLOT_ADDED', `Added weekly slot ${weekday} ${time} to batch ${id}`);
    revalidatePath(`/admin/batches/${id}`);
    redirect(tabUrl(id, 'settings', { ok: 'Weekly slot added.' }));
  }

  async function deleteWeeklySlotAction(formData: FormData) {
    'use server';
    const admin = await requireRole('ADMIN');
    const slotId = String(formData.get('slotId') ?? '');
    if (!slotId) return;
    await prisma.weeklySlot.deleteMany({
      where: { id: slotId, batchId: id },
    });
    await recordAudit(prisma, admin.id, 'WEEKLY_SLOT_REMOVED', `Removed weekly slot ${slotId} from batch ${id}`);
    revalidatePath(`/admin/batches/${id}`);
    redirect(tabUrl(id, 'settings', { ok: 'Weekly slot removed.' }));
  }

  async function addCoTeacherAction(formData: FormData) {
    'use server';
    const admin = await requireRole('ADMIN');
    const teacherId = String(formData.get('teacherId') ?? '').trim();
    const rawRole = String(formData.get('role') ?? 'CO_TEACHER');
    const role =
      rawRole === CoTeacherRole.SUBSTITUTE || rawRole === CoTeacherRole.ASSISTANT
        ? rawRole
        : CoTeacherRole.CO_TEACHER;
    const note = String(formData.get('note') ?? '').trim() || null;

    if (!teacherId) {
      redirect(tabUrl(id, 'settings', { error: 'Select a teacher to add as co-teacher.' }));
    }
    if (teacherId === primaryTeacherId) {
      redirect(tabUrl(id, 'settings', { error: 'Primary teacher is already assigned to this batch.' }));
    }

    let errorMsg: string | null = null;
    try {
      await addBatchCoTeacher({ batchId: id, teacherId, role, note, actorId: admin.id });
    } catch (err) {
      errorMsg = err instanceof Error ? err.message : 'Failed to add co-teacher.';
    }
    if (errorMsg) {
      redirect(tabUrl(id, 'settings', { error: errorMsg }));
    }
    revalidatePath(`/admin/batches/${id}`);
    redirect(tabUrl(id, 'settings', { ok: 'Co-teacher added.' }));
  }

  async function removeCoTeacherAction(formData: FormData) {
    'use server';
    const admin = await requireRole('ADMIN');
    const teacherId = String(formData.get('teacherId') ?? '');
    if (!teacherId) return;
    await removeBatchCoTeacher({ batchId: id, teacherId, actorId: admin.id });
    revalidatePath(`/admin/batches/${id}`);
    redirect(tabUrl(id, 'settings', { ok: 'Co-teacher removed.' }));
  }

  async function toggleArchiveBatchAction(formData: FormData) {
    'use server';
    const admin = await requireRole('ADMIN');
    const intent = String(formData.get('intent') ?? 'archive');
    const archivedAt = intent === 'restore' ? null : new Date();
    await prisma.batch.update({
      where: { id },
      data: { archivedAt },
    });
    await recordAudit(
      prisma,
      admin.id,
      intent === 'restore' ? 'BATCH_RESTORED' : 'BATCH_ARCHIVED',
      `${intent === 'restore' ? 'Restored' : 'Archived'} batch ${id}`,
    );
    revalidatePath(`/admin/batches/${id}`);
    revalidatePath('/admin/batches');
    redirect(tabUrl(id, 'settings', { ok: intent === 'restore' ? 'Batch restored.' : 'Batch archived.' }));
  }

  const classRows: BatchClassRow[] = batch.classes.map((c) => ({
    id: c.id,
    scheduledAtIso: c.scheduledAt.toISOString(),
    defaultDate: istYmd(c.scheduledAt),
    defaultTime: istHm(c.scheduledAt),
    topic: c.topic,
    status: c.status,
    joinUrl: c.joinUrl,
    materials: c.materials.map((m) => ({
      id: m.id,
      title: m.title,
      notes: m.notes,
      fileName: m.fileName,
      hasFile: Boolean(m.fileKey),
    })),
  }));

  const recentClassesForAttendance = batch.classes.slice(0, 12);

  return (
    <div className="space-y-6">
      <PageHeader
        title={batch.name}
        description={`Teacher: ${batch.teacher.name}${batch.coTeachers.length > 0 ? ` (+${batch.coTeachers.length} co-teacher${batch.coTeachers.length === 1 ? '' : 's'})` : ''} · ${batch.durationMinutes} min · ${batch.students.length} student${batch.students.length === 1 ? '' : 's'}${batch.archivedAt ? ' · Archived' : ''}`}
        action={
          <div className="flex items-center gap-2">
            {batch.archivedAt && <Badge variant="warning">Archived</Badge>}
            <Link
              href="/admin/batches"
              className="rounded-lg border border-border bg-card px-3 py-1.5 text-sm font-medium text-foreground hover:bg-muted"
            >
              ← All batches
            </Link>
          </div>
        }
      />

      {sp.ok && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800">
          {sp.ok}
        </div>
      )}
      {sp.error && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-2.5 text-sm text-rose-700">
          {sp.error}
        </div>
      )}

      {/* Tab Bar */}
      <nav className="flex flex-wrap gap-1 border-b border-border pb-px" aria-label="Batch sections">
        {TABS.map((t) => {
          const isActive = activeTab === t.key;
          return (
            <Link
              key={t.key}
              href={`/admin/batches/${id}?tab=${t.key}`}
              className={`rounded-t-lg px-4 py-2 text-sm font-medium transition-colors ${isActive
                ? 'border border-b-0 border-border bg-card text-foreground'
                : 'text-muted-foreground hover:bg-muted/60 hover:text-foreground'
                }`}
            >
              {t.label}
              {t.key === 'classes' && ` (${batch.classes.length})`}
              {t.key === 'students' && ` (${batch.students.length})`}
              {t.key === 'resources' && ` (${batch.resources.length})`}
              {t.key === 'prep' &&
                ` (${batch.classes.reduce((sum, c) => sum + c.materials.length, 0)})`}
              {t.key === 'recordings' && ` (${recordedOrAiClasses.length})`}
              {t.key === 'quizzes' && ` (${batch.quizzes.length})`}
              {t.key === 'doubts' && ` (${markedDoubts.length})`}
            </Link>
          );
        })}
      </nav>

      {/* TAB 1: CLASSES */}
      {activeTab === 'classes' && (
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Schedule a Class</CardTitle>
            </CardHeader>
            <CardContent>
              <ScheduleClassForm
                todayYmd={todayYmd}
                durationMinutes={batch.durationMinutes}
                availability={teacherAvailability}
                leaves={teacherLeaves}
                holidays={holidays}
                bookedSlots={bookedSlots}
                studentSchedules={studentSchedules}
                action={addClassAction}
              />
            </CardContent>
          </Card>

          <BatchClassesTable
            classes={classRows}
            todayYmd={todayYmd}
            durationMinutes={batch.durationMinutes}
            availability={teacherAvailability}
            leaves={teacherLeaves}
            holidays={holidays}
            bookedSlots={bookedSlots}
            studentSchedules={studentSchedules}
            onReschedule={rescheduleClassAction}
            onCancel={cancelClassAction}
            onUpdateTopic={updateClassTopicAction}
          />
        </div>
      )}

      {/* TAB 2: STUDENTS */}
      {activeTab === 'students' && (
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Add Student to Batch</CardTitle>
            </CardHeader>
            <CardContent>
              {availableStudents.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  All active students are already enrolled in this batch.
                </p>
              ) : (
                <form action={addStudentAction} className="flex flex-wrap items-end gap-3">
                  <div className="min-w-[260px] flex-1">
                    <label className="mb-1 block text-xs font-medium text-muted-foreground">Student</label>
                    <select
                      name="studentId"
                      required
                      className="w-full rounded-lg border border-border bg-card px-3 py-2 text-sm"
                    >
                      <option value="">Select a student…</option>
                      {availableStudents.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name} ({s.email})
                        </option>
                      ))}
                    </select>
                  </div>
                  <Button type="submit">Add Student</Button>
                </form>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Enrolled Students ({batch.students.length})</CardTitle>
            </CardHeader>
            <CardContent>
              {batch.students.length === 0 ? (
                <p className="text-sm text-muted-foreground">No students enrolled yet.</p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Student</TableHead>
                      <TableHead>Email</TableHead>
                      <TableHead>Phone</TableHead>
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {batch.students.map((m) => (
                      <TableRow key={m.studentId}>
                        <TableCell className="font-medium">
                          <Link
                            href={`/admin/students/${m.studentId}`}
                            className="text-primary hover:underline"
                          >
                            {m.student.name}
                          </Link>
                        </TableCell>
                        <TableCell>{m.student.email}</TableCell>
                        <TableCell>{m.student.phone ?? '—'}</TableCell>
                        <TableCell className="text-right">
                          <form action={removeStudentAction} className="inline">
                            <input type="hidden" name="studentId" value={m.studentId} />
                            <Button type="submit" size="sm" variant="ghost" className="text-rose-600">
                              Remove
                            </Button>
                          </form>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* TAB 3: ATTENDANCE & FEEDBACK */}
      {activeTab === 'attendance' && (
        <div className="space-y-6">
          {recentClassesForAttendance.length === 0 ? (
            <Card>
              <CardContent className="py-8 text-center text-sm text-muted-foreground">
                No classes scheduled in this batch yet.
              </CardContent>
            </Card>
          ) : (
            recentClassesForAttendance.map((cls) => {
              const attMap = new Map(cls.attendance.map((a) => [a.studentId, isPresentStatus(a.status)]));
              return (
                <Card key={cls.id}>
                  <CardHeader>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <CardTitle>
                          {formatIstDay(cls.scheduledAt)} · {formatIstTime(cls.scheduledAt)}
                        </CardTitle>
                        {cls.topic && (
                          <p className="mt-0.5 text-xs text-muted-foreground">Topic: {cls.topic}</p>
                        )}
                      </div>
                      <Badge variant={cls.status === 'COMPLETED' ? 'success' : 'neutral'}>
                        {cls.status}
                      </Badge>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    {batch.students.length === 0 ? (
                      <p className="text-sm text-muted-foreground">No students in this batch.</p>
                    ) : (
                      <div className="flex flex-wrap gap-2">
                        {batch.students.map((m) => {
                          const marked = attMap.get(m.studentId);
                          return (
                            <div
                              key={m.studentId}
                              className="flex items-center gap-2 rounded-lg border border-border bg-muted/30 px-3 py-1.5 text-xs"
                            >
                              <span className="font-medium text-foreground">{m.student.name}</span>
                              {marked === true ? (
                                <Badge variant="success">Present</Badge>
                              ) : marked === false ? (
                                <Badge variant="danger">Absent</Badge>
                              ) : (
                                <Badge variant="neutral">Not marked</Badge>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {cls.note && (
                      <div className="rounded-lg border border-border bg-muted/20 p-3 text-xs space-y-1">
                        <div className="font-semibold text-foreground">Class Note</div>
                        {cls.note.covered && (
                          <p className="text-muted-foreground">
                            <span className="font-medium text-foreground">Covered:</span> {cls.note.covered}
                          </p>
                        )}
                        {cls.note.homework && (
                          <p className="text-muted-foreground">
                            <span className="font-medium text-foreground">Homework:</span> {cls.note.homework}
                          </p>
                        )}
                        {cls.note.familyNote && (
                          <p className="text-muted-foreground">
                            <span className="font-medium text-foreground">Family note:</span> {cls.note.familyNote}
                          </p>
                        )}
                      </div>
                    )}

                    {cls.feedback.length > 0 && (
                      <div className="space-y-2 border-t border-border pt-3">
                        <div className="text-xs font-semibold text-foreground">Student Feedback</div>
                        <div className="grid gap-2 md:grid-cols-2">
                          {cls.feedback.map((fb) => (
                            <div
                              key={fb.studentId}
                              className="rounded-lg border border-border bg-card p-2.5 text-xs"
                            >
                              <div className="flex items-center justify-between">
                                <span className="font-medium text-foreground">{fb.student.name}</span>
                                <span className="font-semibold text-amber-600">{fb.stars}/5 ★</span>
                              </div>
                              {fb.comment && (
                                <p className="mt-1 text-muted-foreground">{fb.comment}</p>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </CardContent>
                </Card>
              );
            })
          )}
        </div>
      )}

      {/* TAB 4: STUDENT RESOURCES (READ-ONLY VIEW FOR ADMIN) */}
      {activeTab === 'resources' && (
        <Card>
          <CardHeader>
            <CardTitle>Student Resources ({batch.resources.length})</CardTitle>
          </CardHeader>
          <CardContent>
            {batch.resources.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No resources uploaded by teachers yet.
              </p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Title</TableHead>
                    <TableHead>Type</TableHead>
                    <TableHead>Uploaded By</TableHead>
                    <TableHead>Added</TableHead>
                    <TableHead className="text-right">File</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {batch.resources.map((r) => (
                    <TableRow key={r.id}>
                      <TableCell className="font-medium">{r.title}</TableCell>
                      <TableCell>
                        <Badge variant="neutral">{r.type}</Badge>
                      </TableCell>
                      <TableCell>{r.uploadedBy.name}</TableCell>
                      <TableCell>{formatIstDay(r.createdAt)}</TableCell>
                      <TableCell className="text-right">
                        <a
                          href={r.fileUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="text-xs font-medium text-primary hover:underline"
                        >
                          Open file →
                        </a>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      )}

      {/* TAB 5: TEACHER PREP MATERIALS */}
      {activeTab === 'prep' && (
        <Card>
          <CardHeader>
            <CardTitle>Teacher Prep Materials &amp; Topics ({batch.classes.length} classes)</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {batch.classes.length === 0 ? (
              <p className="py-4 text-sm text-muted-foreground">
                No classes scheduled yet. Schedule a class first to attach PPTs, PDFs, or teaching notes.
              </p>
            ) : (
              batch.classes.map((cls) => (
                <div
                  key={cls.id}
                  className="flex flex-wrap items-start justify-between gap-4 rounded-xl border border-border bg-card p-4"
                >
                  <div className="min-w-0 flex-1 space-y-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-foreground">
                        {formatIstDay(cls.scheduledAt)} · {formatIstTime(cls.scheduledAt)} IST
                      </span>
                      <Badge variant={cls.status === 'SCHEDULED' ? 'info' : 'neutral'}>
                        {cls.status}
                      </Badge>
                      {cls.topic && (
                        <span className="rounded-md bg-primary-600/10 px-2 py-0.5 text-xs font-medium text-primary-700">
                          {cls.topic}
                        </span>
                      )}
                    </div>

                    {cls.materials.length === 0 ? (
                      <p className="text-xs text-muted-foreground">No prep files or notes attached yet.</p>
                    ) : (
                      <div className="flex flex-wrap gap-2">
                        {cls.materials.map((m) => (
                          <div
                            key={m.id}
                            className="inline-flex items-center gap-2 rounded-lg border border-border bg-muted/40 px-2.5 py-1 text-xs"
                          >
                            <span className="font-medium text-foreground">{m.title}</span>
                            {m.fileKey && (
                              <a
                                href={`/api/classes/${cls.id}/materials/${m.id}/file`}
                                target="_blank"
                                rel="noreferrer"
                                className="font-medium text-primary-600 hover:underline"
                              >
                                View ↗
                              </a>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <ClassMaterialsManager
                    classId={cls.id}
                    classLabel={`${formatIstDay(cls.scheduledAt)} · ${formatIstTime(cls.scheduledAt)}`}
                    initialTopic={cls.topic}
                    initialMaterials={cls.materials.map((m) => ({
                      id: m.id,
                      title: m.title,
                      notes: m.notes,
                      fileName: m.fileName,
                      hasFile: Boolean(m.fileKey),
                    }))}
                  />
                </div>
              ))
            )}
          </CardContent>
        </Card>
      )}

      {/* TAB 6: RECORDINGS & AI NOTES */}
      {activeTab === 'recordings' && (
        <Card>
          <CardHeader>
            <CardTitle>Recordings &amp; Gemini AI Notes ({recordedOrAiClasses.length})</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {recordedOrAiClasses.length === 0 ? (
              <p className="py-4 text-sm text-muted-foreground">
                No recordings or AI notes for this batch yet.
              </p>
            ) : (
              recordedOrAiClasses.map((cls) => {
                const analysis =
                  cls.transcript?.status === 'READY' &&
                  cls.transcript.analysis &&
                  typeof cls.transcript.analysis === 'object'
                    ? (cls.transcript.analysis as { summary?: string; topics?: string[] })
                    : null;
                return (
                  <div key={cls.id} className="space-y-3 rounded-xl border border-border bg-card p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="font-semibold text-foreground">
                        {formatIstDay(cls.scheduledAt)} · {formatIstTime(cls.scheduledAt)} IST
                        {cls.topic ? ` — ${cls.topic}` : ''}
                      </div>
                      <div className="flex flex-wrap gap-1.5">
                        <Badge
                          variant={
                            cls.recordingStatus === 'PUBLISHED'
                              ? 'success'
                              : cls.recordingStatus === 'STAGED'
                                ? 'warning'
                                : 'neutral'
                          }
                        >
                          {cls.recordingStatus}
                        </Badge>
                        {cls.transcript?.status === 'READY' && <Badge variant="info">AI Notes Ready</Badge>}
                      </div>
                    </div>
                    {cls.driveRecordingUrl && (
                      <RecordingPlayer
                        url={cls.driveRecordingUrl}
                        title={`${batch.name} · ${formatIstDay(cls.scheduledAt)}`}
                        compact
                      />
                    )}
                    {analysis?.summary && (
                      <div className="rounded-lg border border-border bg-muted/40 p-3 text-xs text-muted-foreground">
                        <div className="font-semibold text-foreground">AI Summary</div>
                        <p className="mt-1 whitespace-pre-line">{analysis.summary}</p>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </CardContent>
        </Card>
      )}

      {/* TAB 7: QUIZZES */}
      {activeTab === 'quizzes' && (
        <Card>
          <CardHeader>
            <CardTitle>Batch Quizzes ({batch.quizzes.length})</CardTitle>
          </CardHeader>
          <CardContent>
            {batch.quizzes.length === 0 ? (
              <p className="py-4 text-sm text-muted-foreground">No quizzes created for this batch yet.</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Quiz</TableHead>
                    <TableHead>Questions</TableHead>
                    <TableHead>Attempts</TableHead>
                    <TableHead>Created</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {batch.quizzes.map((q) => (
                    <TableRow key={q.id}>
                      <TableCell className="font-medium">{q.title}</TableCell>
                      <TableCell>{Array.isArray(q.questions) ? q.questions.length : 0}</TableCell>
                      <TableCell>{q._count.attempts}</TableCell>
                      <TableCell>{formatIstDay(q.createdAt)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      )}

      {/* TAB 8: DOUBTS (ONLY MESSAGES MARKED AS DOUBT) */}
      {activeTab === 'doubts' && (
        <Card>
          <CardHeader>
            <CardTitle>Marked Doubts ({markedDoubts.length})</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {markedDoubts.length === 0 ? (
              <p className="py-4 text-sm text-muted-foreground">
                No messages marked as a doubt in this batch yet. Students can mark any chat message with &ldquo;? Doubt&rdquo;.
              </p>
            ) : (
              markedDoubts.map((m) => {
                const meta = parseDoubtMeta(m.aiCheck);
                const text = decryptChatBody(m.body);
                return (
                  <div
                    key={m.id}
                    className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-border bg-card p-3.5 text-sm"
                  >
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-semibold text-foreground">{m.student.name}</span>
                        <span className="text-muted-foreground">
                          by {m.sender.name} ({m.sender.role}) · {formatIstDay(m.createdAt)}{' '}
                          {formatIstTime(m.createdAt)} IST
                        </span>
                      </div>
                      {text && <p className="text-sm text-foreground">{text}</p>}
                      {m.imageUrl && (
                        <a
                          href={m.imageUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-block text-xs font-medium text-primary-600 hover:underline"
                        >
                          View attachment ↗
                        </a>
                      )}
                    </div>
                    <Badge variant={meta.resolved ? 'success' : 'warning'}>
                      {meta.resolved ? 'Resolved' : 'Open Doubt'}
                    </Badge>
                  </div>
                );
              })
            )}
          </CardContent>
        </Card>
      )}

      {/* TAB 5: SETTINGS */}
      {activeTab === 'settings' && (
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Batch Details</CardTitle>
            </CardHeader>
            <CardContent>
              <form action={updateBatchSettingsAction} className="grid gap-4 md:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-muted-foreground">Batch Name</label>
                  <input
                    name="name"
                    type="text"
                    required
                    defaultValue={batch.name}
                    className="w-full rounded-lg border border-border bg-card px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-muted-foreground">Primary Teacher</label>
                  <select
                    name="teacherId"
                    defaultValue={batch.teacherId}
                    required
                    className="w-full rounded-lg border border-border bg-card px-3 py-2 text-sm"
                  >
                    {allTeachers.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name} ({t.email})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-muted-foreground">
                    Default Duration (minutes)
                  </label>
                  <input
                    name="durationMinutes"
                    type="number"
                    min={15}
                    max={240}
                    defaultValue={batch.durationMinutes}
                    required
                    className="w-full rounded-lg border border-border bg-card px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-muted-foreground">Time Zone</label>
                  <input
                    name="timeZone"
                    type="text"
                    defaultValue={batch.timeZone}
                    required
                    className="w-full rounded-lg border border-border bg-card px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-muted-foreground">
                    Schedule Note (optional)
                  </label>
                  <input
                    name="scheduleNote"
                    type="text"
                    defaultValue={batch.scheduleNote ?? ''}
                    placeholder="e.g. Mon / Wed / Fri 5 PM"
                    className="w-full rounded-lg border border-border bg-card px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-muted-foreground">
                    Google Drive Folder Link (optional)
                  </label>
                  <input
                    name="driveLink"
                    type="url"
                    defaultValue={batch.driveLink ?? ''}
                    placeholder="https://drive.google.com/..."
                    className="w-full rounded-lg border border-border bg-card px-3 py-2 text-sm"
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      name="waReminders"
                      defaultChecked={batch.waReminders}
                      className="h-4 w-4 rounded border-border"
                    />
                    <span>Send WhatsApp &amp; email class reminders for this batch</span>
                  </label>
                </div>
                <div className="md:col-span-2">
                  <Button type="submit">Save Batch Settings</Button>
                </div>
              </form>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Weekly Recurring Slots ({batch.weeklySlots.length})</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <form action={addWeeklySlotAction} className="flex flex-wrap items-end gap-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-muted-foreground">Weekday</label>
                  <select
                    name="weekday"
                    defaultValue="1"
                    className="rounded-lg border border-border bg-card px-3 py-2 text-sm"
                  >
                    {WEEKDAYS.map((label, idx) => (
                      <option key={label} value={idx}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-muted-foreground">Time (HH:MM)</label>
                  <input
                    name="time"
                    type="time"
                    defaultValue="17:00"
                    required
                    className="rounded-lg border border-border bg-card px-3 py-2 text-sm"
                  />
                </div>
                <Button type="submit" variant="secondary">
                  Add Slot
                </Button>
              </form>

              {batch.weeklySlots.length === 0 ? (
                <p className="text-sm text-muted-foreground">No weekly recurring slots configured.</p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {batch.weeklySlots.map((slot) => (
                    <form
                      key={slot.id}
                      action={deleteWeeklySlotAction}
                      className="inline-flex items-center gap-2 rounded-lg border border-border bg-muted/40 px-3 py-1.5 text-sm"
                    >
                      <input type="hidden" name="slotId" value={slot.id} />
                      <span>
                        {WEEKDAYS[slot.weekday] ?? `Day ${slot.weekday}`} · {slot.time}
                      </span>
                      <button
                        type="submit"
                        className="text-xs font-semibold text-rose-600 hover:underline"
                        title="Remove slot"
                      >
                        ✕
                      </button>
                    </form>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Co-Teachers ({batch.coTeachers.length})</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {availableCoTeachers.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No other active teachers available to assign. All active teachers are already assigned to this batch, or you can invite more teachers from{' '}
                  <Link href="/admin/teachers" className="font-medium text-primary hover:underline">
                    Admin → Teachers
                  </Link>
                  .
                </p>
              ) : (
                <form action={addCoTeacherAction} className="grid gap-3 md:grid-cols-4">
                  <div className="md:col-span-2">
                    <label className="mb-1 block text-xs font-medium text-muted-foreground">
                      Add Co-Teacher
                    </label>
                    <select
                      name="teacherId"
                      required
                      className="w-full rounded-lg border border-border bg-card px-3 py-2 text-sm"
                    >
                      <option value="">Select a teacher…</option>
                      {availableCoTeachers.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name} ({t.email})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-muted-foreground">Role</label>
                    <select
                      name="role"
                      defaultValue={CoTeacherRole.CO_TEACHER}
                      className="w-full rounded-lg border border-border bg-card px-3 py-2 text-sm"
                    >
                      <option value={CoTeacherRole.CO_TEACHER}>Co-Teacher</option>
                      <option value={CoTeacherRole.SUBSTITUTE}>Substitute</option>
                      <option value={CoTeacherRole.ASSISTANT}>Assistant</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs font-medium text-muted-foreground">
                      Note (optional)
                    </label>
                    <input
                      name="note"
                      type="text"
                      placeholder="e.g. Doubt support"
                      className="w-full rounded-lg border border-border bg-card px-3 py-2 text-sm"
                    />
                  </div>
                  <div className="md:col-span-4">
                    <Button type="submit" variant="secondary">
                      Assign Co-Teacher
                    </Button>
                  </div>
                </form>
              )}

              {batch.coTeachers.length === 0 ? (
                <p className="text-sm text-muted-foreground">No co-teachers assigned.</p>
              ) : (
                <div className="divide-y divide-border rounded-lg border border-border">
                  {batch.coTeachers.map((ct) => (
                    <div
                      key={ct.teacherId}
                      className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm"
                    >
                      <div className="space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <Link
                            href={`/admin/teachers/${ct.teacherId}`}
                            className="font-medium text-primary hover:underline"
                          >
                            {ct.teacher.name}
                          </Link>
                          <Badge
                            variant={
                              ct.role === CoTeacherRole.SUBSTITUTE
                                ? 'warning'
                                : ct.role === CoTeacherRole.ASSISTANT
                                  ? 'info'
                                  : 'neutral'
                            }
                          >
                            {ct.role === CoTeacherRole.CO_TEACHER
                              ? 'Co-Teacher'
                              : ct.role === CoTeacherRole.SUBSTITUTE
                                ? 'Substitute'
                                : 'Assistant'}
                          </Badge>
                        </div>
                        <p className="text-xs text-muted-foreground">
                          {ct.teacher.email}
                          {ct.note ? ` · ${ct.note}` : ''}
                          {ct.addedBy ? ` · Added by ${ct.addedBy.name}` : ''}
                        </p>
                      </div>
                      <form action={removeCoTeacherAction}>
                        <input type="hidden" name="teacherId" value={ct.teacherId} />
                        <Button type="submit" size="sm" variant="ghost" className="text-rose-600">
                          Remove
                        </Button>
                      </form>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>{batch.archivedAt ? 'Restore Batch' : 'Archive Batch'}</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-sm text-muted-foreground">
                {batch.archivedAt
                  ? 'This batch is currently archived. Restoring it will make it active again.'
                  : 'Archiving hides this batch from active schedules without deleting class history.'}
              </p>
              <form action={toggleArchiveBatchAction}>
                <input type="hidden" name="intent" value={batch.archivedAt ? 'restore' : 'archive'} />
                <Button
                  type="submit"
                  variant={batch.archivedAt ? 'primary' : 'danger'}
                >
                  {batch.archivedAt ? 'Restore Batch' : 'Archive Batch'}
                </Button>
              </form>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
