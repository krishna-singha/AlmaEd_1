import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { ResourceType, type AttendanceStatus } from '@prisma/client';
import { auth } from '@/modules/identity/auth';
import { requireRole } from '@/modules/identity/guards';
import { prisma } from '@/modules/platform/prisma';
import {
  decryptChatBody,
  parseDoubtMeta,
  sendDoubtMessage,
  updateDoubtMessageMeta,
} from '@/modules/comms/doubt';
import { createBatchResource, uploadResourceFile } from '@/modules/learning/resources';
import { isPresentStatus } from '@/modules/learning/attendance';
import { isJoinWindowOpen } from '@/modules/meetings/join-window';
import { FlashBanner } from '@/components/flash-banner';
import { JoinMeetButton } from '@/components/join-meet-button';
import { formatIstDay, formatIstTime } from '@/shared/ist';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge, ClassStatusBadge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { QuizBuilder } from '@/components/quiz-builder';

export const dynamic = 'force-dynamic';

type TabKey = 'classes' | 'prep' | 'students' | 'resources' | 'quizzes' | 'doubts' | 'recordings';

const TABS: Array<{ key: TabKey; label: string }> = [
  { key: 'classes', label: 'Classes & Attendance' },
  { key: 'prep', label: 'Prep Materials' },
  { key: 'students', label: 'Students' },
  { key: 'resources', label: 'Notes & Assignments' },
  { key: 'quizzes', label: 'Quizzes' },
  { key: 'doubts', label: 'Doubts' },
  { key: 'recordings', label: 'Recordings & Gemini Notes' },
];

const inputClass =
  'h-9 w-full rounded-md border border-line-strong bg-surface px-3 text-sm text-ink placeholder:text-ink-subtle focus:border-primary-600 focus:outline-none';

function pickTab(raw: string | undefined): TabKey {
  if (
    raw === 'prep' ||
    raw === 'students' ||
    raw === 'resources' ||
    raw === 'quizzes' ||
    raw === 'doubts' ||
    raw === 'recordings'
  ) {
    return raw;
  }
  return 'classes';
}

function buildResourcePath(batchId: string, safeName: string): string {
  return `batches/${batchId}/${Date.now()}-${safeName}`;
}

export default async function TeacherBatchPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string; ok?: string; error?: string }>;
}) {
  const session = await auth();
  if (!session?.user?.id) redirect('/login');

  const { id } = await params;
  const sp = await searchParams;
  const activeTab = pickTab(sp.tab);
  const now = new Date();

  const batch = await prisma.batch.findFirst({
    where: {
      id,
      archivedAt: null,
      OR: [
        { teacherId: session.user.id },
        { coTeachers: { some: { teacherId: session.user.id } } },
      ],
    },
    include: {
      teacher: { select: { id: true, name: true } },
      coTeachers: { include: { teacher: { select: { id: true, name: true } } } },
      students: {
        include: { student: { select: { id: true, name: true, email: true } } },
        orderBy: { student: { name: 'asc' } },
      },
      resources: {
        orderBy: { createdAt: 'desc' },
        include: {
          uploadedBy: { select: { name: true } },
          submissions: {
            include: { student: { select: { id: true, name: true } } },
            orderBy: { submittedAt: 'desc' },
          },
        },
      },
      quizzes: {
        orderBy: { createdAt: 'desc' },
        include: {
          attempts: {
            include: { student: { select: { id: true, name: true } } },
            orderBy: { createdAt: 'desc' },
          },
        },
      },
      classes: {
        orderBy: { scheduledAt: 'desc' },
        take: 40,
        include: {
          note: true,
          attendance: {
            include: { markedBy: { select: { name: true } } },
          },
          transcript: true,
          materials: {
            orderBy: { createdAt: 'asc' },
            select: { id: true, title: true, fileName: true, notes: true },
          },
          _count: { select: { materials: true } },
        },
      },
      doubtMessages: {
        orderBy: { createdAt: 'desc' },
        take: 60,
        include: {
          sender: { select: { name: true, role: true } },
          student: { select: { name: true } },
        },
      },
    },
  });
  if (!batch) notFound();

  async function saveClassAttendance(formData: FormData) {
    'use server';
    const actor = await requireRole('TEACHER');
    const classId = String(formData.get('classId') ?? '');
    if (!classId) return;

    const cls = await prisma.class.findFirst({
      where: {
        id: classId,
        batchId: id,
        OR: [
          { teacherId: actor.id },
          { batch: { coTeachers: { some: { teacherId: actor.id } } } },
        ],
      },
      include: { batch: { select: { students: { select: { studentId: true } } } } },
    });
    if (!cls) return;

    const ts = new Date();
    if (cls.status === 'CANCELLED' || cls.status === 'REMOVED' || cls.scheduledAt > ts) {
      redirect(
        `/teacher/batches/${id}?tab=classes&error=Attendance+can+only+be+marked+after+the+class+starts.`,
      );
    }

    await prisma.$transaction(async (tx) => {
      for (const s of cls.batch.students) {
        const raw = String(formData.get(`status_${s.studentId}`) ?? 'PRESENT');
        const status: AttendanceStatus =
          raw === 'LATE' || raw === 'ABSENT' || raw === 'EXCUSED' ? raw : 'PRESENT';
        await tx.attendance.upsert({
          where: { classId_studentId: { classId, studentId: s.studentId } },
          create: { classId, studentId: s.studentId, status, markedById: actor.id, markedAt: ts },
          update: { status, markedById: actor.id, markedAt: ts },
        });
      }
      if (cls.status === 'SCHEDULED' && cls.scheduledAt < ts) {
        await tx.class.update({ where: { id: classId }, data: { status: 'COMPLETED' } });
      }
    });

    revalidatePath(`/teacher/batches/${id}`);
    redirect(`/teacher/batches/${id}?tab=classes&ok=Attendance+saved.`);
  }

  async function replyDoubt(formData: FormData) {
    'use server';
    const actor = await requireRole('TEACHER');
    const studentId = String(formData.get('studentId') ?? '');
    const body = String(formData.get('body') ?? '').trim();
    if (!studentId || !body) return;
    await sendDoubtMessage({ batchId: id, studentId, senderId: actor.id, body });
    revalidatePath(`/teacher/batches/${id}`);
    redirect(`/teacher/batches/${id}?tab=students&ok=Message+sent.`);
  }

  async function uploadNoteOrResource(formData: FormData) {
    'use server';
    const actor = await requireRole('TEACHER');
    const title = String(formData.get('title') ?? '').trim();
    const rawType = String(formData.get('type') ?? 'NOTE');
    const type = Object.values(ResourceType).includes(rawType as ResourceType)
      ? (rawType as ResourceType)
      : ResourceType.NOTE;
    const linkUrl = String(formData.get('linkUrl') ?? '').trim();
    const dueRaw = String(formData.get('dueAt') ?? '').trim();
    const file = formData.get('file');
    if (!title) {
      redirect(`/teacher/batches/${id}?tab=resources&error=Title+is+required.`);
    }

    let finalUrl = linkUrl;
    let uploadError: string | null = null;
    if (file instanceof File && file.size > 0) {
      if (file.size > 15 * 1024 * 1024) {
        redirect(`/teacher/batches/${id}?tab=resources&error=File+must+be+15+MB+or+smaller.`);
      }
      try {
        const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
        const path = buildResourcePath(id, safeName);
        finalUrl = await uploadResourceFile(path, file);
      } catch (err) {
        uploadError = err instanceof Error ? err.message : 'File upload failed.';
      }
    }
    if (uploadError) {
      redirect(`/teacher/batches/${id}?tab=resources&error=${encodeURIComponent(uploadError)}`);
    }
    if (!finalUrl) {
      redirect(`/teacher/batches/${id}?tab=resources&error=Upload+a+file+or+paste+a+URL.`);
    }

    const dueAt = dueRaw ? new Date(`${dueRaw}T23:59:00+05:30`) : undefined;
    await createBatchResource({
      batchId: id,
      uploadedById: actor.id,
      type,
      title,
      fileUrl: finalUrl,
      dueAt,
    });
    revalidatePath(`/teacher/batches/${id}`);
    redirect(`/teacher/batches/${id}?tab=resources&ok=Resource+published+to+batch.`);
  }

  async function deleteResourceAction(formData: FormData) {
    'use server';
    await requireRole('TEACHER');
    const resourceId = String(formData.get('resourceId') ?? '');
    if (!resourceId) return;
    await prisma.resource.deleteMany({ where: { id: resourceId, batchId: id } });
    revalidatePath(`/teacher/batches/${id}`);
    redirect(`/teacher/batches/${id}?tab=resources&ok=Resource+deleted.`);
  }

  async function gradeHomeworkAction(formData: FormData) {
    'use server';
    await requireRole('TEACHER');
    const submissionId = String(formData.get('submissionId') ?? '');
    const marks = Number(formData.get('marks'));
    const maxMarks = Number(formData.get('maxMarks') ?? 10);
    const comment = String(formData.get('comment') ?? '').trim() || null;
    if (!submissionId || !Number.isFinite(marks)) return;

    await prisma.homeworkSubmission.update({
      where: { id: submissionId },
      data: {
        marks: Math.round(marks),
        maxMarks: Number.isFinite(maxMarks) && maxMarks > 0 ? Math.round(maxMarks) : 10,
        comment,
        markedAt: new Date(),
      },
    });
    revalidatePath(`/teacher/batches/${id}`);
    redirect(`/teacher/batches/${id}?tab=resources&ok=Homework+graded.`);
  }

  async function createBatchQuizAction(formData: FormData) {
    'use server';
    const actor = await requireRole('TEACHER');
    const title = String(formData.get('title') ?? '').trim();
    const rawQuestions = String(formData.get('questionsJson') ?? '[]');

    let parsed: Array<{ prompt: string; options: string[]; answer: number }> = [];
    try {
      const arr = JSON.parse(rawQuestions);
      if (Array.isArray(arr)) {
        parsed = arr
          .map((item) => {
            const prompt = String(item?.prompt ?? '').trim();
            const options = Array.isArray(item?.options)
              ? item.options.map((o: unknown) => String(o ?? '').trim()).filter(Boolean)
              : [];
            const ans = Number(item?.answer ?? 0);
            return {
              prompt,
              options,
              answer: Number.isInteger(ans) && ans >= 0 && ans < options.length ? ans : 0,
            };
          })
          .filter((q) => q.prompt.length > 0 && q.options.length >= 2);
      }
    } catch {
      parsed = [];
    }

    if (!title || parsed.length === 0) {
      redirect(
        `/teacher/batches/${id}?tab=quizzes&error=Provide+a+quiz+title+and+at+least+one+question+with+2%2B+options.`,
      );
    }

    await prisma.quiz.create({
      data: {
        batchId: id,
        title,
        createdById: actor.id,
        questions: parsed,
      },
    });
    revalidatePath(`/teacher/batches/${id}`);
    revalidatePath('/teacher/quizzes');
    redirect(`/teacher/batches/${id}?tab=quizzes&ok=Quiz+created.`);
  }

  async function deleteBatchQuizAction(formData: FormData) {
    'use server';
    const actor = await requireRole('TEACHER');
    const quizId = String(formData.get('quizId') ?? '').trim();
    if (!quizId) return;

    await prisma.quiz.deleteMany({
      where: {
        id: quizId,
        batchId: id,
        batch: {
          OR: [{ teacherId: actor.id }, { coTeachers: { some: { teacherId: actor.id } } }],
        },
      },
    });
    revalidatePath(`/teacher/batches/${id}`);
    revalidatePath('/teacher/quizzes');
    redirect(`/teacher/batches/${id}?tab=quizzes&ok=Quiz+deleted.`);
  }

  async function resolveDoubtAction(formData: FormData) {
    'use server';
    await requireRole('TEACHER');
    const messageId = String(formData.get('messageId') ?? '').trim();
    if (!messageId) return;
    await updateDoubtMessageMeta({ messageId, resolved: true });
    revalidatePath(`/teacher/batches/${id}`);
    redirect(`/teacher/batches/${id}?tab=doubts&ok=Doubt+marked+resolved.`);
  }

  // Per-student stats for Students tab
  const studentStats = batch.students.map((m) => {
    const sid = m.student.id;
    let present = 0;
    let marked = 0;
    for (const c of batch.classes) {
      const a = c.attendance.find((row) => row.studentId === sid);
      if (a) {
        marked += 1;
        if (isPresentStatus(a.status)) present += 1;
      }
    }
    const hwCount = batch.resources.reduce(
      (s, r) => s + r.submissions.filter((sub) => sub.studentId === sid).length,
      0,
    );
    const quizAtts = batch.quizzes.flatMap((q) => q.attempts.filter((a) => a.studentId === sid));
    const avgQuiz =
      quizAtts.length > 0
        ? Math.round(
            (quizAtts.reduce((s, a) => s + (a.total > 0 ? a.score / a.total : 0), 0) /
              quizAtts.length) *
              100,
          )
        : null;
    return {
      student: m.student,
      present,
      marked,
      attPct: marked > 0 ? Math.round((present / marked) * 100) : null,
      hwCount,
      quizCount: quizAtts.length,
      avgQuiz,
    };
  });

  const recordedClasses = batch.classes.filter(
    (c) => Boolean(c.driveRecordingUrl) || Boolean(c.geminiDocId) || Boolean(c.transcript),
  );

  const prepClasses = batch.classes
    .filter((c) => c._count.materials > 0 || Boolean(c.topic))
    .sort((a, b) => a.scheduledAt.getTime() - b.scheduledAt.getTime());

  const markedDoubts = batch.doubtMessages.filter((m) => {
    const meta = parseDoubtMeta(m.aiCheck);
    return meta.isDoubt && !meta.deleted;
  });

  const openDoubtsCount = markedDoubts.filter((m) => !parseDoubtMeta(m.aiCheck).resolved).length;

  const nextClass = batch.classes
    .filter((c) => c.status === 'SCHEDULED' && c.scheduledAt >= now)
    .sort((a, b) => a.scheduledAt.getTime() - b.scheduledAt.getTime())[0];

  return (
    <div className="space-y-6">
      <PageHeader
        title={batch.name}
        description={`Teacher: ${batch.teacher.name}${batch.coTeachers.length > 0 ? ` · Co-Teachers: ${batch.coTeachers.map((c) => c.teacher.name).join(', ')}` : ''} · ${batch.durationMinutes} min · ${batch.students.length} student${batch.students.length === 1 ? '' : 's'}`}
        action={
          <Link
            href="/teacher"
            className="inline-flex h-8 items-center rounded-md border border-line bg-surface px-3 text-xs font-medium text-ink hover:bg-surface-muted"
          >
            ← My batches
          </Link>
        }
      />

      <FlashBanner message={sp.ok} variant="success" durationMs={5000} clearParams={['ok']} />
      <FlashBanner message={sp.error} variant="danger" durationMs={7000} clearParams={['error']} />

      {/* Next Class Spotlight */}
      {nextClass && (
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-primary-600/25 bg-primary-600/[0.05] px-4 py-3.5">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <Badge variant="info">Next Class</Badge>
              {nextClass.kind === 'TEST' && <Badge variant="info">Test</Badge>}
              <span className="font-medium text-ink-muted">
                {formatIstDay(nextClass.scheduledAt)} · {formatIstTime(nextClass.scheduledAt)} IST ({nextClass.durationMinutes} min)
              </span>
            </div>
            {nextClass.topic && (
              <div className="text-sm font-semibold text-ink">Topic: {nextClass.topic}</div>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Link
              href={`/teacher/classes/${nextClass.id}/prep`}
              className={buttonVariants({
                size: 'sm',
                variant: nextClass._count.materials > 0 ? 'secondary' : 'outline',
              })}
            >
              {nextClass._count.materials > 0
                ? `Prep Materials (${nextClass._count.materials})`
                : 'Prep Materials'}
            </Link>
            <JoinMeetButton
              classId={nextClass.id}
              scheduledAtIso={nextClass.scheduledAt.toISOString()}
              durationMinutes={nextClass.durationMinutes}
              hasJoinUrl={Boolean(nextClass.joinUrl)}
              initialOpen={
                Boolean(nextClass.joinUrl) &&
                isJoinWindowOpen(nextClass.scheduledAt, nextClass.durationMinutes, now)
              }
            />
          </div>
        </div>
      )}

      {/* Tabs */}
      <nav className="flex flex-wrap gap-1 border-b border-line pb-px" aria-label="Batch sections">
        {TABS.map((t) => {
          const isActive = activeTab === t.key;
          return (
            <Link
              key={t.key}
              href={`/teacher/batches/${id}?tab=${t.key}`}
              className={`rounded-t-lg px-4 py-2 text-sm font-medium transition-colors ${
                isActive
                  ? 'border border-b-0 border-line bg-surface text-ink'
                  : 'text-ink-muted hover:bg-surface-muted/60 hover:text-ink'
              }`}
            >
              {t.label}
              {t.key === 'classes' && ` (${batch.classes.length})`}
              {t.key === 'prep' && ` (${prepClasses.length})`}
              {t.key === 'students' && ` (${batch.students.length})`}
              {t.key === 'resources' && ` (${batch.resources.length})`}
              {t.key === 'quizzes' && ` (${batch.quizzes.length})`}
              {t.key === 'doubts' && ` (${openDoubtsCount > 0 ? `${openDoubtsCount} open` : markedDoubts.length})`}
              {t.key === 'recordings' && ` (${recordedClasses.length})`}
            </Link>
          );
        })}
      </nav>

      {/* TAB 1: CLASSES & ATTENDANCE */}
      {activeTab === 'classes' && (
        <Card>
          <CardHeader>
            <CardTitle>Classes &amp; Attendance ({batch.classes.length})</CardTitle>
          </CardHeader>
          <CardContent>
            {batch.classes.length === 0 ? (
              <p className="py-6 text-center text-sm text-ink-subtle">
                No classes scheduled in this batch yet.
              </p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Date &amp; Time</TableHead>
                    <TableHead>Topic</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Meet</TableHead>
                    <TableHead>Prep</TableHead>
                    <TableHead>Attendance</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {batch.classes.map((c) => {
                    const attMap = new Map(c.attendance.map((a) => [a.studentId, a]));
                    const canJoin =
                      Boolean(c.joinUrl) && isJoinWindowOpen(c.scheduledAt, c.durationMinutes, now);
                    const lastMarked = c.attendance[0];

                    return (
                      <TableRow key={c.id}>
                        <TableCell data-sort-value={c.scheduledAt.toISOString()}>
                          <div className="font-medium text-ink">
                            {formatIstDay(c.scheduledAt)} · {formatIstTime(c.scheduledAt)}
                          </div>
                          <div className="text-[11px] text-ink-subtle">{c.durationMinutes} min</div>
                        </TableCell>
                        <TableCell>
                          {c.kind === 'TEST' && (
                            <Badge variant="info" className="mr-1.5">
                              Test
                            </Badge>
                          )}
                          {c.topic ?? '—'}
                        </TableCell>
                        <TableCell>
                          <ClassStatusBadge status={c.status} scheduledAt={c.scheduledAt} now={now} />
                        </TableCell>
                        <TableCell>
                          {c.status === 'SCHEDULED' ? (
                            <JoinMeetButton
                              classId={c.id}
                              scheduledAtIso={c.scheduledAt.toISOString()}
                              durationMinutes={c.durationMinutes}
                              hasJoinUrl={Boolean(c.joinUrl)}
                              initialOpen={canJoin}
                            />
                          ) : (
                            <span className="text-xs text-ink-subtle">—</span>
                          )}
                        </TableCell>
                        <TableCell>
                          <Link
                            href={`/teacher/classes/${c.id}/prep`}
                            className={buttonVariants({
                              size: 'sm',
                              variant: c._count.materials > 0 ? 'secondary' : 'outline',
                            })}
                          >
                            {c._count.materials > 0 ? `Prep (${c._count.materials})` : 'Prep'}
                          </Link>
                        </TableCell>
                        <TableCell>
                          {c.status === 'CANCELLED' || c.status === 'REMOVED' ? (
                            <span className="text-xs text-ink-subtle">Cancelled</span>
                          ) : c.scheduledAt > now ? (
                            <span className="text-xs text-ink-subtle">Available after start</span>
                          ) : batch.students.length === 0 ? (
                            <span className="text-xs text-ink-subtle">No students</span>
                          ) : (
                            <form action={saveClassAttendance} className="space-y-1.5">
                              <input type="hidden" name="classId" value={c.id} />
                              <div className="flex flex-wrap items-center gap-2">
                                {batch.students.map((m) => {
                                  const att = attMap.get(m.student.id);
                                  const curStatus: AttendanceStatus = att
                                    ? att.status
                                    : 'PRESENT';
                                  return (
                                    <div
                                      key={m.student.id}
                                      className="inline-flex items-center gap-1.5 rounded-md border border-line bg-surface-muted/40 px-2 py-1 text-xs"
                                    >
                                      <span className="font-medium text-ink">{m.student.name}</span>
                                      <select
                                        name={`status_${m.student.id}`}
                                        defaultValue={curStatus}
                                        aria-label={`Attendance for ${m.student.name}`}
                                        className="h-6 rounded border border-line-strong bg-surface px-1.5 text-xs text-ink"
                                      >
                                        <option value="PRESENT">Present</option>
                                        <option value="LATE">Late</option>
                                        <option value="ABSENT">Absent</option>
                                        <option value="EXCUSED">Excused</option>
                                      </select>
                                      {att && (
                                        <Badge
                                          variant={
                                            att.status === 'PRESENT'
                                              ? 'success'
                                              : att.status === 'LATE'
                                                ? 'warning'
                                                : att.status === 'ABSENT'
                                                  ? 'danger'
                                                  : 'neutral'
                                          }
                                        >
                                          {att.status}
                                        </Badge>
                                      )}
                                    </div>
                                  );
                                })}
                                <Button type="submit" size="sm" variant="secondary">
                                  Save
                                </Button>
                              </div>
                              {lastMarked && (
                                <div className="text-[11px] text-ink-subtle">
                                  Marked by {lastMarked.markedBy?.name ?? 'System'} · {formatIstDay(lastMarked.markedAt)} {formatIstTime(lastMarked.markedAt)}
                                </div>
                              )}
                            </form>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      )}

      {/* TAB 1B: PREP MATERIALS */}
      {activeTab === 'prep' && (
        <Card>
          <CardHeader>
            <CardTitle>Prep Materials &amp; Teaching Notes ({prepClasses.length})</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {prepClasses.length === 0 ? (
              <p className="py-6 text-center text-sm text-ink-subtle">
                No topics or prep materials attached by admin yet.
              </p>
            ) : (
              prepClasses.map((c) => (
                <div
                  key={c.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-surface p-4"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-semibold text-ink">
                        {formatIstDay(c.scheduledAt)} · {formatIstTime(c.scheduledAt)} IST
                      </span>
                      {c.kind === 'TEST' && <Badge variant="info">Test</Badge>}
                      <ClassStatusBadge status={c.status} scheduledAt={c.scheduledAt} now={now} />
                    </div>
                    {c.topic && <div className="text-sm font-medium text-ink">{c.topic}</div>}
                    {c.materials.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {c.materials.map((m) => (
                          <Badge key={m.id} variant="neutral">
                            {m.title}
                            {m.fileName ? ` (${m.fileName})` : ''}
                          </Badge>
                        ))}
                      </div>
                    )}
                  </div>
                  <Link
                    href={`/teacher/classes/${c.id}/prep`}
                    className={buttonVariants({ size: 'sm', variant: 'primary' })}
                  >
                    Open Prep Viewer →
                  </Link>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      )}

      {/* TAB 2: STUDENTS */}
      {activeTab === 'students' && (
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Enrolled Students ({studentStats.length})</CardTitle>
            </CardHeader>
            <CardContent>
              {studentStats.length === 0 ? (
                <p className="text-sm text-ink-subtle">No students enrolled in this batch.</p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Student</TableHead>
                      <TableHead>Attendance</TableHead>
                      <TableHead>Homework Submitted</TableHead>
                      <TableHead>Quizzes</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {studentStats.map((s) => (
                      <TableRow key={s.student.id}>
                        <TableCell>
                          <div className="font-medium text-ink">{s.student.name}</div>
                          <div className="text-xs text-ink-subtle">{s.student.email}</div>
                        </TableCell>
                        <TableCell>
                          {s.attPct !== null ? (
                            <Badge variant={s.attPct >= 75 ? 'success' : 'warning'}>
                              {s.present}/{s.marked} ({s.attPct}%)
                            </Badge>
                          ) : (
                            '—'
                          )}
                        </TableCell>
                        <TableCell>{s.hwCount}</TableCell>
                        <TableCell>
                          {s.quizCount > 0 ? (
                            <Badge variant="info">
                              {s.quizCount} ({s.avgQuiz}% avg)
                            </Badge>
                          ) : (
                            '0'
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>

          {batch.students.length > 0 && (
            <Card>
              <CardHeader>
                <CardTitle>Send Message to Student (Doubt Chat)</CardTitle>
              </CardHeader>
              <CardContent>
                <form action={replyDoubt} className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                  <select name="studentId" required className={inputClass}>
                    {batch.students.map((s) => (
                      <option key={s.student.id} value={s.student.id}>{s.student.name}</option>
                    ))}
                  </select>
                  <input
                    name="body"
                    placeholder="Write a message (no phone/email)"
                    required
                    className={`sm:col-span-2 ${inputClass}`}
                  />
                  <Button type="submit">Send Message</Button>
                </form>
              </CardContent>
            </Card>
          )}
        </div>
      )}

      {/* TAB 3: NOTES, ASSIGNMENTS & HOMEWORK GRADING */}
      {activeTab === 'resources' && (
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <CardTitle>Upload Handwritten Notes, Assignments &amp; Tests</CardTitle>
            </CardHeader>
            <CardContent>
              <form action={uploadNoteOrResource} className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-ink-muted">Type</label>
                  <select name="type" defaultValue="NOTE" className={inputClass}>
                    <option value="NOTE">Handwritten / Class Note</option>
                    <option value="ASSIGNMENT">Assignment</option>
                    <option value="TEST">Test Paper</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-ink-muted">Title</label>
                  <input name="title" placeholder="e.g. Ch 3 Handwritten Notes" required className={inputClass} />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-ink-muted">
                    Due Date (optional, for assignments)
                  </label>
                  <input name="dueAt" type="date" className={inputClass} />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-ink-muted">
                    Upload PDF / Image
                  </label>
                  <input
                    name="file"
                    type="file"
                    accept=".pdf,image/*"
                    className="w-full text-xs text-ink-muted file:mr-2 file:rounded file:border-0 file:bg-surface-muted file:px-2.5 file:py-1.5 file:text-xs file:font-medium file:text-ink"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-ink-muted">
                    Or Paste External Link
                  </label>
                  <input name="linkUrl" type="url" placeholder="https://drive.google.com/..." className={inputClass} />
                </div>
                <div className="flex items-end">
                  <Button type="submit" className="w-full">Send to Batch</Button>
                </div>
              </form>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Published Resources &amp; Homework Submissions ({batch.resources.length})</CardTitle>
            </CardHeader>
            <CardContent className="divide-y divide-line">
              {batch.resources.length === 0 ? (
                <p className="py-6 text-center text-sm text-ink-subtle">No notes or assignments uploaded yet.</p>
              ) : (
                batch.resources.map((r) => (
                  <div key={r.id} className="space-y-3 py-4 first:pt-0 last:pb-0">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <Badge variant={r.type === 'ASSIGNMENT' ? 'warning' : r.type === 'TEST' ? 'danger' : 'info'}>
                          {r.type}
                        </Badge>
                        <span className="font-medium text-ink">{r.title}</span>
                        <span className="text-xs text-ink-subtle">
                          · {r.uploadedBy.name} · {formatIstDay(r.createdAt)} {formatIstTime(r.createdAt)}
                          {r.dueAt ? ` · Due ${formatIstDay(r.dueAt)}` : ''}
                        </span>
                      </div>
                      <div className="flex items-center gap-3">
                        <a
                          href={r.fileUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="text-xs font-medium text-primary-600 hover:underline"
                        >
                          Open file →
                        </a>
                        <form action={deleteResourceAction} className="inline">
                          <input type="hidden" name="resourceId" value={r.id} />
                          <button type="submit" className="text-xs font-medium text-danger hover:underline">
                            Delete
                          </button>
                        </form>
                      </div>
                    </div>

                    {r.submissions.length > 0 && (
                      <div className="space-y-2 rounded-lg border border-line bg-surface-muted/30 p-3">
                        <div className="text-xs font-semibold text-ink">
                          Student Submissions ({r.submissions.length})
                        </div>
                        {r.submissions.map((sub) => (
                          <div
                            key={sub.id}
                            className="flex flex-wrap items-center justify-between gap-3 border-t border-line pt-2 first:border-t-0 first:pt-0 text-xs"
                          >
                            <div className="space-y-0.5">
                              <div className="font-medium text-ink">
                                {sub.student.name}{' '}
                                <span className="text-ink-subtle">
                                  · Submitted {formatIstDay(sub.submittedAt)} {formatIstTime(sub.submittedAt)}
                                </span>
                              </div>
                              {sub.answer && <p className="text-ink-muted">{sub.answer}</p>}
                              {sub.fileUrl && (
                                <a
                                  href={sub.fileUrl}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="text-primary-600 hover:underline"
                                >
                                  View attachment →
                                </a>
                              )}
                            </div>

                            <form action={gradeHomeworkAction} className="flex flex-wrap items-center gap-1.5">
                              <input type="hidden" name="submissionId" value={sub.id} />
                              <input
                                name="marks"
                                type="number"
                                defaultValue={sub.marks ?? ''}
                                placeholder="Marks"
                                required
                                className="h-7 w-16 rounded border border-line-strong bg-surface px-2 text-xs text-ink"
                              />
                              <span className="text-ink-subtle">/</span>
                              <input
                                name="maxMarks"
                                type="number"
                                defaultValue={sub.maxMarks ?? 10}
                                className="h-7 w-14 rounded border border-line-strong bg-surface px-2 text-xs text-ink"
                              />
                              <input
                                name="comment"
                                type="text"
                                defaultValue={sub.comment ?? ''}
                                placeholder="Feedback"
                                className="h-7 w-32 rounded border border-line-strong bg-surface px-2 text-xs text-ink"
                              />
                              <Button type="submit" size="sm" variant="secondary">
                                {sub.markedAt ? 'Update' : 'Grade'}
                              </Button>
                            </form>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* TAB 4: QUIZZES */}
      {activeTab === 'quizzes' && (
        <div className="space-y-6">
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle>Create Quiz for {batch.name}</CardTitle>
                <Link href="/teacher/quizzes" className="text-xs font-medium text-primary-600 hover:underline">
                  All quizzes across batches →
                </Link>
              </div>
            </CardHeader>
            <CardContent>
              <QuizBuilder fixedBatchId={id} action={createBatchQuizAction} />
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle>Batch Quizzes &amp; Attempts ({batch.quizzes.length})</CardTitle>
                <span className="text-xs text-ink-subtle">Showing quizzes for {batch.name} only</span>
              </div>
            </CardHeader>
            <CardContent className="divide-y divide-line">
              {batch.quizzes.length === 0 ? (
                <p className="py-6 text-center text-sm text-ink-subtle">No quizzes created for this batch yet.</p>
              ) : (
                batch.quizzes.map((q) => {
                  const questions = Array.isArray(q.questions)
                    ? (q.questions as Array<{ prompt?: string; options?: string[]; answer?: number }>)
                    : [];
                  const avgPct =
                    q.attempts.length > 0
                      ? Math.round(
                          (q.attempts.reduce((s, a) => s + (a.total > 0 ? a.score / a.total : 0), 0) /
                            q.attempts.length) *
                            100,
                        )
                      : null;

                  return (
                    <div key={q.id} className="space-y-2.5 py-4 first:pt-0 last:pb-0">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-semibold text-ink">{q.title}</span>
                            <Badge variant="neutral">{questions.length} Qs</Badge>
                            {avgPct !== null && <Badge variant="success">Avg {avgPct}%</Badge>}
                          </div>
                          <p className="mt-0.5 text-xs text-ink-subtle">
                            Created {formatIstDay(q.createdAt)} · {q.attempts.length} attempt(s)
                          </p>
                        </div>
                        <form action={deleteBatchQuizAction}>
                          <input type="hidden" name="quizId" value={q.id} />
                          <Button type="submit" size="sm" variant="outline">
                            Delete
                          </Button>
                        </form>
                      </div>

                      {questions.length > 0 && (
                        <details className="rounded-lg border border-line bg-surface-muted px-3 py-2 text-xs">
                          <summary className="cursor-pointer font-medium text-ink">
                            Preview {questions.length} question{questions.length === 1 ? '' : 's'}
                          </summary>
                          <ol className="mt-2 space-y-2 pl-4 list-decimal">
                            {questions.map((item, qi) => (
                              <li key={qi} className="text-ink-muted">
                                <span className="font-medium text-ink">{item.prompt ?? 'Untitled question'}</span>
                                {Array.isArray(item.options) && item.options.length > 0 && (
                                  <div className="mt-1 flex flex-wrap gap-1.5">
                                    {item.options.map((opt, oi) => (
                                      <span
                                        key={oi}
                                        className={`rounded px-1.5 py-0.5 ${
                                          oi === item.answer
                                            ? 'bg-emerald-50 font-medium text-emerald-700'
                                            : 'bg-surface text-ink-subtle'
                                        }`}
                                      >
                                        {String.fromCharCode(65 + oi)}. {opt}
                                      </span>
                                    ))}
                                  </div>
                                )}
                              </li>
                            ))}
                          </ol>
                        </details>
                      )}

                      {q.attempts.length > 0 && (
                        <div className="flex flex-wrap gap-2">
                          {q.attempts.map((a) => (
                            <Badge key={a.id} variant="success">
                              {a.student.name}: {a.score}/{a.total} ({formatIstDay(a.createdAt)})
                            </Badge>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </CardContent>
          </Card>
        </div>
      )}

      {/* TAB 4B: MARKED DOUBTS */}
      {activeTab === 'doubts' && (
        <Card>
          <CardHeader>
            <CardTitle>
              Marked Doubts ({markedDoubts.length} total · {openDoubtsCount} open)
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {markedDoubts.length === 0 ? (
              <p className="py-6 text-center text-sm text-ink-subtle">
                No messages marked as doubts in this batch yet. Students can mark any message with &ldquo;? Doubt&rdquo; in chat.
              </p>
            ) : (
              markedDoubts.map((m) => {
                const meta = parseDoubtMeta(m.aiCheck);
                const text = decryptChatBody(m.body);
                return (
                  <div
                    key={m.id}
                    className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-line bg-surface p-4 text-sm"
                  >
                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-semibold text-ink">{m.student.name}</span>
                        <span className="text-ink-subtle">
                          {formatIstDay(m.createdAt)} · {formatIstTime(m.createdAt)} IST
                        </span>
                        <Badge variant={meta.resolved ? 'success' : 'warning'}>
                          {meta.resolved ? 'Resolved' : 'Open Doubt'}
                        </Badge>
                      </div>
                      {text && <p className="whitespace-pre-wrap text-sm text-ink">{text}</p>}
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
                    {!meta.resolved && (
                      <form action={resolveDoubtAction}>
                        <input type="hidden" name="messageId" value={m.id} />
                        <Button type="submit" size="sm" variant="secondary">
                          Mark Resolved
                        </Button>
                      </form>
                    )}
                  </div>
                );
              })
            )}
          </CardContent>
        </Card>
      )}

      {/* TAB 5: RECORDINGS, TRANSCRIPTS & GEMINI NOTES */}
      {activeTab === 'recordings' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-surface px-4 py-2.5 text-xs">
            <span className="text-ink-muted">
              Showing recordings &amp; Gemini notes for <strong className="text-ink">{batch.name}</strong>
            </span>
            <div className="flex flex-wrap gap-3">
              <Link href="/teacher/recordings/guide" className="font-medium text-ink-muted hover:text-primary-600 hover:underline">
                How to record &amp; upload guide
              </Link>
              <Link href="/teacher/recordings" className="font-medium text-primary-600 hover:underline">
                All recordings &amp; Gemini notes →
              </Link>
            </div>
          </div>
          {recordedClasses.length === 0 ? (
            <Card>
              <CardContent className="py-8 text-center text-sm text-ink-subtle">
                No automatic recordings, Gemini docs, or AI transcripts recorded for this batch yet.
              </CardContent>
            </Card>
          ) : (
            recordedClasses.map((c) => {
              const tr = c.transcript;
              const analysis = (tr?.analysis ?? null) as {
                summary?: string;
                topics?: string[];
                homework?: string;
                highlights?: string[];
              } | null;

              return (
                <Card key={c.id}>
                  <CardHeader>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <CardTitle>
                          {formatIstDay(c.scheduledAt)} · {formatIstTime(c.scheduledAt)} IST
                        </CardTitle>
                        <p className="mt-0.5 text-xs text-ink-muted">
                          {c.topic ? `Topic: ${c.topic} · ` : ''}
                          {c.durationMinutes} min
                          {tr?.analysedAt
                            ? ` · Gemini analysed ${formatIstDay(tr.analysedAt)} ${formatIstTime(tr.analysedAt)}`
                            : tr
                              ? ` · Updated ${formatIstDay(tr.updatedAt)} ${formatIstTime(tr.updatedAt)}`
                              : ''}
                        </p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {tr && (
                          <Badge
                            variant={
                              tr.status === 'READY'
                                ? 'success'
                                : tr.status === 'PENDING'
                                  ? 'warning'
                                  : 'neutral'
                            }
                          >
                            Transcript: {tr.status}
                          </Badge>
                        )}
                        {c.driveRecordingUrl && (
                          <a
                            href={c.driveRecordingUrl}
                            target="_blank"
                            rel="noreferrer"
                            className={buttonVariants({ variant: 'secondary', size: 'sm' })}
                          >
                            Open Recording →
                          </a>
                        )}
                        {c.geminiDocId && (
                          <a
                            href={`https://docs.google.com/document/d/${encodeURIComponent(c.geminiDocId)}/edit`}
                            target="_blank"
                            rel="noreferrer"
                            className={buttonVariants({ variant: 'outline', size: 'sm' })}
                          >
                            Gemini Notes Doc →
                          </a>
                        )}
                      </div>
                    </div>
                  </CardHeader>
                  <CardContent className="space-y-3 text-sm">
                    {analysis?.summary && (
                      <div className="rounded-lg border border-line bg-surface-muted/30 p-3">
                        <div className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
                          AI Summary
                        </div>
                        <p className="mt-1 text-sm text-ink">{analysis.summary}</p>
                        {analysis.topics && analysis.topics.length > 0 && (
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            {analysis.topics.map((tp, i) => (
                              <Badge key={i} variant="info">{tp}</Badge>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {tr?.rawText && (
                      <details className="rounded-lg border border-line bg-surface p-3">
                        <summary className="cursor-pointer text-xs font-medium text-ink-muted hover:text-ink">
                          View Transcript Text ({formatIstDay(tr.updatedAt)} · {formatIstTime(tr.updatedAt)})
                        </summary>
                        <pre className="mt-2 max-h-64 overflow-y-auto whitespace-pre-wrap text-xs leading-relaxed text-ink-muted">
                          {tr.rawText}
                        </pre>
                      </details>
                    )}
                  </CardContent>
                </Card>
              );
            })
          )}
        </div>
      )}
    </div>
  );
}
