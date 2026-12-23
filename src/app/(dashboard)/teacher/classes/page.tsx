import Link from 'next/link';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import type { AttendanceStatus } from '@prisma/client';
import { requireRole } from '@/modules/identity/guards';
import { prisma } from '@/modules/platform/prisma';
import { isJoinWindowOpen } from '@/modules/meetings/join-window';
import { JoinMeetButton } from '@/components/join-meet-button';
import { isPresentStatus } from '@/modules/learning/attendance';
import { saveAndAnalyseTranscript } from '@/modules/insights/transcript-action';
import { formatIstDay, formatIstTime } from '@/shared/ist';
import { FlashBanner } from '@/components/flash-banner';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge, ClassStatusBadge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { RecordingPlayer } from '@/components/recording-player';
import { RecordingStagingUploader } from '@/components/recording-staging-uploader';

export const dynamic = 'force-dynamic';

type TabKey = 'attendance' | 'upcoming' | 'history';

type SearchParams = Promise<{
  tab?: string;
  batchId?: string;
  q?: string;
  filter?: string;
  ok?: string;
  error?: string;
}>;

const inputClass =
  'h-9 w-full rounded-lg border border-line-strong bg-surface px-3 text-xs text-ink placeholder:text-ink-subtle focus:border-primary-600 focus:outline-none';

function buildUrl(params: Record<string, string | undefined>): string {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v) qs.set(k, v);
  }
  const s = qs.toString();
  return s ? `/teacher/classes?${s}` : '/teacher/classes';
}

export default async function TeacherClassesPage({ searchParams }: { searchParams: SearchParams }) {
  const actor = await requireRole('TEACHER');
  const sp = await searchParams;
  const tab: TabKey =
    sp.tab === 'upcoming' || sp.tab === 'history' ? sp.tab : 'attendance';
  const batchId = (sp.batchId ?? '').trim();
  const q = (sp.q ?? '').trim().toLowerCase();
  const filter = sp.filter === 'pending' ? 'pending' : 'all';

  const now = new Date();
  const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);

  const [batches, rawClasses] = await Promise.all([
    prisma.batch.findMany({
      where: {
        archivedAt: null,
        OR: [{ teacherId: actor.id }, { coTeachers: { some: { teacherId: actor.id } } }],
      },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    }),
    prisma.class.findMany({
      where: {
        status: { not: 'REMOVED' },
        OR: [
          { teacherId: actor.id },
          { batch: { coTeachers: { some: { teacherId: actor.id } } } },
        ],
        ...(batchId ? { batchId } : {}),
        scheduledAt: { gte: thirtyDaysAgo },
      },
      include: {
        batch: {
          select: {
            id: true,
            name: true,
            students: {
              select: { student: { select: { id: true, name: true } } },
              orderBy: { student: { name: 'asc' } },
            },
          },
        },
        attendance: { select: { studentId: true, status: true } },
        note: { select: { covered: true, homework: true, familyNote: true, updatedAt: true } },
        transcript: { select: { status: true, analysedAt: true } },
        _count: { select: { materials: true } },
      },
      orderBy: { scheduledAt: 'desc' },
      take: 100,
    }),
  ]);

  const classes = q
    ? rawClasses.filter((c) => {
        const hay = [
          c.batch.name,
          c.topic ?? '',
          ...c.batch.students.map((s) => s.student.name),
        ]
          .join(' ')
          .toLowerCase();
        return hay.includes(q);
      })
    : rawClasses;

  const upcoming = classes
    .filter((c) => c.scheduledAt >= now && c.status === 'SCHEDULED')
    .sort((a, b) => a.scheduledAt.getTime() - b.scheduledAt.getTime());

  const startedOrPast = classes.filter(
    (c) => (c.scheduledAt <= now || c.status !== 'SCHEDULED') && c.status !== 'CANCELLED',
  );
  const needsAttendance = startedOrPast.filter((c) => c.attendance.length === 0);
  const attendanceSavedCount = startedOrPast.length - needsAttendance.length;
  const aiOrRecordedCount = classes.filter(
    (c) => Boolean(c.driveRecordingUrl) || Boolean(c.geminiDocId) || c.transcript?.status === 'READY',
  ).length;

  const visiblePastForms = filter === 'pending' ? needsAttendance : startedOrPast.slice(0, 20);

  async function saveAttendanceAndNotes(formData: FormData) {
    'use server';
    const teacher = await requireRole('TEACHER');
    const classId = String(formData.get('classId') ?? '').trim();
    if (!classId) return;

    const cls = await prisma.class.findFirst({
      where: {
        id: classId,
        OR: [
          { teacherId: teacher.id },
          { batch: { coTeachers: { some: { teacherId: teacher.id } } } },
        ],
      },
      include: { batch: { select: { students: { select: { studentId: true } } } } },
    });
    if (!cls || cls.status === 'CANCELLED' || cls.status === 'REMOVED' || cls.scheduledAt > new Date()) {
      redirect('/teacher/classes?error=Cannot+mark+attendance+for+a+cancelled+or+future+class.');
    }

    const covered = String(formData.get('covered') ?? '').trim() || null;
    const homework = String(formData.get('homework') ?? '').trim() || null;
    const familyNote = String(formData.get('familyNote') ?? '').trim() || null;
    const ts = new Date();

    await prisma.$transaction(async (tx) => {
      for (const s of cls.batch.students) {
        const raw = String(formData.get(`status_${s.studentId}`) ?? 'PRESENT');
        const status: AttendanceStatus =
          raw === 'LATE' || raw === 'ABSENT' || raw === 'EXCUSED' ? raw : 'PRESENT';
        await tx.attendance.upsert({
          where: { classId_studentId: { classId, studentId: s.studentId } },
          update: { status, markedById: teacher.id, markedAt: ts },
          create: { classId, studentId: s.studentId, status, markedById: teacher.id, markedAt: ts },
        });
      }

      if (covered || homework || familyNote) {
        await tx.classNote.upsert({
          where: { classId },
          update: { covered, homework, familyNote, teacherId: teacher.id },
          create: { classId, teacherId: teacher.id, covered, homework, familyNote },
        });
      }

      if (cls.status === 'SCHEDULED' && cls.scheduledAt <= ts) {
        await tx.class.update({
          where: { id: classId },
          data: { status: 'COMPLETED' },
        });
      }
    });

    revalidatePath('/teacher/classes');
    revalidatePath(`/teacher/batches/${cls.batchId}`);
    redirect('/teacher/classes?ok=Attendance+and+notes+saved.');
  }

  async function generateTranscriptNotes(formData: FormData) {
    'use server';
    const teacher = await requireRole('TEACHER');
    const classId = String(formData.get('classId') ?? '').trim();
    if (!classId) return;

    const cls = await prisma.class.findFirst({
      where: {
        id: classId,
        OR: [
          { teacherId: teacher.id },
          { batch: { coTeachers: { some: { teacherId: teacher.id } } } },
        ],
      },
      select: { id: true, batchId: true },
    });
    if (!cls) {
      redirect('/teacher/classes?error=Not+authorized+for+this+class.');
    }

    const file = formData.get('transcriptFile');
    let rawText = String(formData.get('transcriptText') ?? '').trim();
    if (file instanceof File && file.size > 0) {
      rawText = await file.text();
    }

    if (rawText.trim().length < 20) {
      redirect('/teacher/classes?error=Upload+a+.txt/.vtt+file+or+paste+at+least+20+characters+of+transcript.');
    }

    const res = await saveAndAnalyseTranscript({
      classId: cls.id,
      teacherId: teacher.id,
      rawText,
    });

    revalidatePath('/teacher/classes');
    revalidatePath('/teacher/recordings');
    revalidatePath(`/teacher/batches/${cls.batchId}`);
    if (res.analysed) {
      redirect('/teacher/classes?ok=AI+notes+generated+from+transcript.');
    }
    redirect(`/teacher/classes?ok=Transcript+saved+(AI+note:+${encodeURIComponent(res.errorMessage ?? 'pending')}).`);
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Attendance & Class Notes"
        description="Mark student attendance, save teaching notes, upload recordings, and open class prep."
        action={
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 rounded-lg border border-line bg-surface p-1 text-xs">
              {(
                [
                  { key: 'attendance', label: `Attendance (${visiblePastForms.length})` },
                  { key: 'upcoming', label: `Upcoming (${upcoming.length})` },
                  { key: 'history', label: `Past 30d (${startedOrPast.length})` },
                ] as const
              ).map((t) => (
                <Link
                  key={t.key}
                  href={buildUrl({ tab: t.key, batchId, q: sp.q, filter })}
                  className={`rounded-md px-2.5 py-1 font-medium whitespace-nowrap ${
                    tab === t.key ? 'bg-primary-600 text-white' : 'text-ink-muted hover:text-ink'
                  }`}
                >
                  {t.label}
                </Link>
              ))}
            </div>
            <Link href="/teacher/recordings" className={buttonVariants({ size: 'sm', variant: 'outline' })}>
              Recordings
            </Link>
          </div>
        }
      />

      <FlashBanner message={sp.ok} variant="success" durationMs={5000} clearParams={['ok']} />
      <FlashBanner message={sp.error} variant="danger" durationMs={7000} clearParams={['error']} />

      {/* KPI Summary */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Link
          href={buildUrl({ tab: 'attendance', batchId, q: sp.q, filter: 'pending' })}
          className="block transition-transform hover:-translate-y-0.5"
        >
          <Card className="h-full hover:border-amber-400">
            <CardContent className="py-3">
              <p className="text-xs text-ink-subtle">Needs Attendance</p>
              <p className="mt-1 text-xl font-semibold text-amber-600">{needsAttendance.length}</p>
            </CardContent>
          </Card>
        </Link>
        <Link
          href={buildUrl({ tab: 'upcoming', batchId, q: sp.q })}
          className="block transition-transform hover:-translate-y-0.5"
        >
          <Card className="h-full hover:border-primary-600/40">
            <CardContent className="py-3">
              <p className="text-xs text-ink-subtle">Upcoming Classes</p>
              <p className="mt-1 text-xl font-semibold text-ink">{upcoming.length}</p>
            </CardContent>
          </Card>
        </Link>
        <Link
          href={buildUrl({ tab: 'history', batchId, q: sp.q })}
          className="block transition-transform hover:-translate-y-0.5"
        >
          <Card className="h-full hover:border-emerald-400">
            <CardContent className="py-3">
              <p className="text-xs text-ink-subtle">Attendance Saved (30d)</p>
              <p className="mt-1 text-xl font-semibold text-emerald-600">{attendanceSavedCount}</p>
            </CardContent>
          </Card>
        </Link>
        <Link href="/teacher/recordings" className="block transition-transform hover:-translate-y-0.5">
          <Card className="h-full hover:border-primary-600/40">
            <CardContent className="py-3">
              <p className="text-xs text-ink-subtle">Recordings / AI Notes</p>
              <p className="mt-1 text-xl font-semibold text-primary-600">{aiOrRecordedCount}</p>
            </CardContent>
          </Card>
        </Link>
      </div>

      {/* Filters */}
      <Card>
        <CardContent className="py-3">
          <form method="GET" className="flex flex-wrap items-center gap-2">
            <input type="hidden" name="tab" value={tab} />
            <input type="hidden" name="filter" value={filter} />
            <select
              name="batchId"
              defaultValue={batchId}
              className="h-9 rounded-lg border border-line-strong bg-surface px-2.5 text-sm text-ink focus:border-primary-600 focus:outline-none"
            >
              <option value="">All batches</option>
              {batches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </select>
            <input
              name="q"
              defaultValue={sp.q ?? ''}
              placeholder="Search batch, topic, or student..."
              className="h-9 min-w-[200px] flex-1 rounded-lg border border-line-strong bg-surface px-3 text-sm text-ink focus:border-primary-600 focus:outline-none"
            />
            <Button type="submit" size="sm" variant="outline">
              Apply
            </Button>
            {(batchId || q || filter !== 'all') && (
              <Link href={buildUrl({ tab })} className={buttonVariants({ size: 'sm', variant: 'ghost' })}>
                Clear
              </Link>
            )}
          </form>
        </CardContent>
      </Card>

      {/* TAB 1: Attendance & Notes */}
      {tab === 'attendance' && (
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <CardTitle>Mark Attendance &amp; Notes ({visiblePastForms.length})</CardTitle>
              <div className="flex items-center gap-1.5 text-xs">
                <Link
                  href={buildUrl({ tab: 'attendance', batchId, q: sp.q, filter: 'all' })}
                  className={buttonVariants({ size: 'sm', variant: filter === 'all' ? 'primary' : 'outline' })}
                >
                  All recent ({startedOrPast.length})
                </Link>
                <Link
                  href={buildUrl({ tab: 'attendance', batchId, q: sp.q, filter: 'pending' })}
                  className={buttonVariants({ size: 'sm', variant: filter === 'pending' ? 'primary' : 'outline' })}
                >
                  Needs attendance ({needsAttendance.length})
                </Link>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            {visiblePastForms.length === 0 ? (
              <p className="py-6 text-center text-sm text-ink-subtle">
                {filter === 'pending'
                  ? 'All started classes have attendance marked.'
                  : 'No started or past classes in the last 30 days.'}
              </p>
            ) : (
              visiblePastForms.map((c) => {
                const attMap = new Map(c.attendance.map((a) => [a.studentId, a.status]));
                const presentCount = c.attendance.filter((a) => isPresentStatus(a.status)).length;
                const hasRecording = Boolean(c.driveRecordingUrl) || Boolean(c.recordingStagingKey);
                const hasAi = c.transcript?.status === 'READY';

                return (
                  <div key={c.id} className="rounded-xl border border-line bg-surface p-4 shadow-xs">
                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <Link
                          href={`/teacher/batches/${c.batch.id}`}
                          className="font-semibold text-primary-600 hover:underline"
                        >
                          {c.batch.name}
                        </Link>
                        <span className="text-xs text-ink-muted">
                          {formatIstDay(c.scheduledAt)} · {formatIstTime(c.scheduledAt)} IST
                        </span>
                        {c.topic && <Badge variant="neutral">{c.topic}</Badge>}
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {hasAi && <Badge variant="info">AI Notes Ready</Badge>}
                        {c.driveRecordingUrl ? (
                          <Badge variant="success">Video Ready</Badge>
                        ) : c.recordingStagingKey ? (
                          <Badge variant="warning">Video Queued</Badge>
                        ) : null}
                        <Badge variant={c.attendance.length > 0 ? 'success' : 'warning'}>
                          {c.attendance.length > 0
                            ? `Attendance: ${presentCount}/${c.batch.students.length}`
                            : 'Needs attendance'}
                        </Badge>
                      </div>
                    </div>

                    <form action={saveAttendanceAndNotes} className="space-y-3">
                      <input type="hidden" name="classId" value={c.id} />

                      {c.batch.students.length > 0 && (
                        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                          {c.batch.students.map((s) => {
                            const current = attMap.get(s.student.id) ?? 'PRESENT';
                            return (
                              <div
                                key={s.student.id}
                                className="flex items-center justify-between gap-2 rounded-lg border border-line bg-surface-muted/60 px-3 py-1.5 text-xs"
                              >
                                <span className="truncate font-medium text-ink">{s.student.name}</span>
                                <select
                                  name={`status_${s.student.id}`}
                                  defaultValue={current}
                                  className="h-7 rounded border border-line-strong bg-surface px-2 text-xs text-ink focus:border-primary-600 focus:outline-none"
                                >
                                  <option value="PRESENT">Present</option>
                                  <option value="LATE">Late</option>
                                  <option value="ABSENT">Absent</option>
                                  <option value="EXCUSED">Excused</option>
                                </select>
                              </div>
                            );
                          })}
                        </div>
                      )}

                      <div className="grid gap-2.5 sm:grid-cols-3">
                        <input
                          name="covered"
                          defaultValue={c.note?.covered ?? ''}
                          placeholder="Topics covered"
                          className={inputClass}
                        />
                        <input
                          name="homework"
                          defaultValue={c.note?.homework ?? ''}
                          placeholder="Homework assigned"
                          className={inputClass}
                        />
                        <input
                          name="familyNote"
                          defaultValue={c.note?.familyNote ?? ''}
                          placeholder="Note for parents (optional)"
                          className={inputClass}
                        />
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <Button type="submit" size="sm" variant="primary">
                          Save Attendance &amp; Notes
                        </Button>
                        <Link
                          href={`/teacher/batches/${c.batch.id}`}
                          className="text-xs font-medium text-ink-subtle hover:text-primary-600 hover:underline"
                        >
                          Open batch workbench →
                        </Link>
                      </div>
                    </form>

                    {/* Collapsible Recording & AI Transcript section so the list stays clean */}
                    <details className="mt-3 rounded-lg border border-line bg-surface-muted/40 px-3 py-2 text-xs">
                      <summary className="flex cursor-pointer items-center justify-between font-medium text-ink">
                        <span>
                          Recording &amp; AI Transcript
                          {hasRecording || hasAi ? ' (Available)' : ' (Upload video or .txt/.vtt)'}
                        </span>
                        <span className="text-[11px] text-ink-subtle">Expand</span>
                      </summary>
                      <div className="mt-3 space-y-3 border-t border-line pt-3">
                        {c.driveRecordingUrl && (
                          <RecordingPlayer
                            url={c.driveRecordingUrl}
                            title={`${c.batch.name} · ${formatIstDay(c.scheduledAt)}`}
                            compact
                          />
                        )}

                        <RecordingStagingUploader
                          classId={c.id}
                          hasStaged={Boolean(c.recordingStagingKey)}
                          expiresAtIso={c.recordingStagingExpiresAt?.toISOString() ?? null}
                        />

                        <form action={generateTranscriptNotes} className="space-y-2 border-t border-line pt-3">
                          <input type="hidden" name="classId" value={c.id} />
                          <div className="font-medium text-ink">
                            {hasAi ? 'Regenerate AI Notes (.txt / .vtt)' : 'Upload Transcript (.txt / .vtt) for AI Notes'}
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <input
                              type="file"
                              name="transcriptFile"
                              accept=".txt,.vtt,text/plain,text/vtt"
                              className="text-xs text-ink-muted file:mr-2 file:rounded file:border file:border-line file:bg-surface file:px-2 file:py-1 file:text-xs file:font-medium file:text-ink"
                            />
                            <span className="text-[11px] text-ink-subtle">or paste transcript below:</span>
                          </div>
                          <textarea
                            name="transcriptText"
                            rows={3}
                            placeholder="Paste class transcript or Meet captions here..."
                            className="w-full rounded-lg border border-line-strong bg-surface p-2 text-xs text-ink placeholder:text-ink-subtle focus:border-primary-600 focus:outline-none"
                          />
                          <Button type="submit" size="sm" variant="outline">
                            Generate AI Notes
                          </Button>
                        </form>
                      </div>
                    </details>
                  </div>
                );
              })
            )}
          </CardContent>
        </Card>
      )}

      {/* TAB 2: Upcoming Classes */}
      {tab === 'upcoming' && (
        <Card>
          <CardHeader>
            <CardTitle>Upcoming Classes ({upcoming.length})</CardTitle>
          </CardHeader>
          <CardContent>
            {upcoming.length === 0 ? (
              <p className="py-6 text-center text-sm text-ink-subtle">No upcoming classes scheduled.</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Date &amp; Time</TableHead>
                    <TableHead>Batch</TableHead>
                    <TableHead>Students</TableHead>
                    <TableHead>Topic</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead sortable={false}>Join</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {upcoming.map((c) => (
                    <TableRow key={c.id}>
                      <TableCell data-sort-value={c.scheduledAt.getTime()}>
                        <div className="font-medium text-ink">{formatIstDay(c.scheduledAt)}</div>
                        <div className="text-xs text-ink-subtle">
                          {formatIstTime(c.scheduledAt)} IST · {c.durationMinutes} min
                        </div>
                      </TableCell>
                      <TableCell data-sort-value={c.batch.name}>
                        <Link href={`/teacher/batches/${c.batch.id}`} className="font-medium text-primary-600 hover:underline">
                          {c.batch.name}
                        </Link>
                      </TableCell>
                      <TableCell data-sort-value={c.batch.students.map((s) => s.student.name).join(', ')}>
                        {c.batch.students.map((s) => s.student.name).join(', ') || '—'}
                      </TableCell>
                      <TableCell data-sort-value={c.topic ?? ''}>
                        {c.topic || <span className="text-ink-subtle">—</span>}
                      </TableCell>
                      <TableCell data-sort-value={c.status}>
                        <ClassStatusBadge status={c.status} scheduledAt={c.scheduledAt} />
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Link
                            href={`/teacher/classes/${c.id}/prep`}
                            className={buttonVariants({
                              size: 'sm',
                              variant: c._count.materials > 0 ? 'secondary' : 'outline',
                            })}
                          >
                            {c._count.materials > 0 ? `Prep (${c._count.materials})` : 'Prep'}
                          </Link>
                          <JoinMeetButton
                            classId={c.id}
                            scheduledAtIso={c.scheduledAt.toISOString()}
                            durationMinutes={c.durationMinutes}
                            hasJoinUrl={Boolean(c.joinUrl)}
                            initialOpen={Boolean(c.joinUrl) && isJoinWindowOpen(c.scheduledAt, c.durationMinutes, now)}
                          />
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>
      )}

      {/* TAB 3: Past 30 Days Summary */}
      {tab === 'history' && (
        <Card>
          <CardHeader>
            <CardTitle>Past 30 Days Summary ({startedOrPast.length})</CardTitle>
          </CardHeader>
          <CardContent>
            {startedOrPast.length === 0 ? (
              <p className="py-6 text-center text-sm text-ink-subtle">No past classes in the last 30 days.</p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Date &amp; Time</TableHead>
                    <TableHead>Batch</TableHead>
                    <TableHead>Topic</TableHead>
                    <TableHead>Attendance</TableHead>
                    <TableHead>AI / Recording</TableHead>
                    <TableHead sortable={false}>Batch</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {startedOrPast.map((c) => {
                    const present = c.attendance.filter((a) => isPresentStatus(a.status)).length;
                    const total = c.batch.students.length;
                    const hasAiOrRec =
                      Boolean(c.driveRecordingUrl) || Boolean(c.geminiDocId) || c.transcript?.status === 'READY';
                    return (
                      <TableRow key={c.id}>
                        <TableCell data-sort-value={c.scheduledAt.getTime()}>
                          {formatIstDay(c.scheduledAt)} · {formatIstTime(c.scheduledAt)}
                        </TableCell>
                        <TableCell data-sort-value={c.batch.name}>
                          <Link href={`/teacher/batches/${c.batch.id}`} className="font-medium text-primary-600 hover:underline">
                            {c.batch.name}
                          </Link>
                        </TableCell>
                        <TableCell data-sort-value={c.topic ?? c.note?.covered ?? ''}>
                          {c.topic || c.note?.covered || <span className="text-ink-subtle">—</span>}
                        </TableCell>
                        <TableCell data-sort-value={c.attendance.length > 0 ? present : -1}>
                          {c.attendance.length > 0 ? (
                            <Badge variant="success">
                              {present}/{total} present
                            </Badge>
                          ) : (
                            <Badge variant="warning">Unmarked</Badge>
                          )}
                        </TableCell>
                        <TableCell data-sort-value={hasAiOrRec ? 1 : 0}>
                          {hasAiOrRec ? (
                            <Badge variant="success">Available</Badge>
                          ) : (
                            <span className="text-xs text-ink-subtle">—</span>
                          )}
                        </TableCell>
                        <TableCell>
                          <Link
                            href={`/teacher/batches/${c.batch.id}`}
                            className={buttonVariants({ size: 'sm', variant: 'ghost' })}
                          >
                            Open →
                          </Link>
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
    </div>
  );
}
