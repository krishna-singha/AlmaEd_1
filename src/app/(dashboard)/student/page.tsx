import Link from 'next/link';
import { redirect } from 'next/navigation';
import { auth } from '@/modules/identity/auth';
import { prisma } from '@/modules/platform/prisma';
import { isPresentStatus } from '@/modules/learning/attendance';
import { isJoinWindowOpen } from '@/modules/meetings/join-window';
import { JoinMeetButton } from '@/components/join-meet-button';
import { formatIstDay, formatIstTime } from '@/shared/ist';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { buttonVariants } from '@/components/ui/button';
import { Badge, ClassStatusBadge } from '@/components/ui/badge';

export const dynamic = 'force-dynamic';

export default async function StudentDashboardPage() {
  const session = await auth();
  if (!session?.user) redirect('/login');

  const now = new Date();
  const todayIst = formatIstDay(now);

  const memberships = await prisma.batchStudent.findMany({
    where: { studentId: session.user.id, batch: { archivedAt: null } },
    select: {
      batchId: true,
      batch: {
        select: {
          id: true,
          name: true,
          durationMinutes: true,
          teacher: { select: { name: true } },
          classes: {
            where: { status: 'SCHEDULED', scheduledAt: { gte: now } },
            orderBy: { scheduledAt: 'asc' },
            take: 1,
            select: { scheduledAt: true, topic: true, kind: true },
          },
        },
      },
    },
    orderBy: { batch: { name: 'asc' } },
  });
  const batchIds = memberships.map((m) => m.batchId);

  const [classes, attendanceRows, unratedClasses, pendingQuizzes] =
    await Promise.all([
      prisma.class.findMany({
        where: {
          status: 'SCHEDULED',
          scheduledAt: { gte: now },
          batch: { archivedAt: null, students: { some: { studentId: session.user.id } } },
        },
        include: { batch: { select: { id: true, name: true } }, teacher: { select: { name: true } } },
        orderBy: { scheduledAt: 'asc' },
        take: 15,
      }),
      prisma.attendance.findMany({
        where: { studentId: session.user.id },
        select: { status: true },
      }),
      batchIds.length > 0
        ? prisma.class.findMany({
            where: {
              batchId: { in: batchIds },
              status: 'COMPLETED',
              scheduledAt: { gte: new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000) },
              attendance: {
                some: {
                  studentId: session.user.id,
                  status: { in: ['PRESENT', 'LATE'] },
                },
              },
              feedback: { none: { studentId: session.user.id } },
            },
            include: { batch: { select: { name: true } } },
            orderBy: { scheduledAt: 'desc' },
            take: 3,
          })
        : Promise.resolve([]),
      batchIds.length > 0
        ? prisma.quiz.findMany({
            where: {
              batchId: { in: batchIds },
              attempts: { none: { studentId: session.user.id } },
            },
            include: { batch: { select: { name: true } } },
            orderBy: { createdAt: 'desc' },
            take: 4,
          })
        : Promise.resolve([]),
    ]);

  const todaysClasses = classes.filter((c) => formatIstDay(c.scheduledAt) === todayIst);
  const presentCount = attendanceRows.filter((a) => isPresentStatus(a.status)).length;
  const nextClass = classes[0] ?? null;

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Welcome, ${session.user.name}`}
        description="Join upcoming classes, attempt quizzes, submit homework, and track attendance."
        action={
          <div className="flex flex-wrap gap-2">
            <Link href="/student/calendar" className={buttonVariants({ variant: 'secondary', size: 'sm' })}>
              Calendar
            </Link>
            <Link href="/student/reschedule" className={buttonVariants({ variant: 'secondary', size: 'sm' })}>
              Reschedule
            </Link>
            <Link href="/student/quizzes" className={buttonVariants({ variant: 'primary', size: 'sm' })}>
              Quizzes
            </Link>
          </div>
        }
      />

      {/* KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Link href="/student/calendar" className="block transition-transform hover:-translate-y-0.5">
          <Card className="h-full hover:border-primary-600/40">
            <CardContent className="pt-5">
              <div className="text-xs font-medium uppercase tracking-wide text-ink-subtle">Today&apos;s Classes</div>
              <div className="mt-1.5 text-2xl font-bold text-ink">{todaysClasses.length}</div>
              <div className="mt-1 text-xs text-ink-muted">{classes.length} upcoming scheduled</div>
            </CardContent>
          </Card>
        </Link>

        <Link href="/student/history" className="block transition-transform hover:-translate-y-0.5">
          <Card className="h-full hover:border-primary-600/40">
            <CardContent className="pt-5">
              <div className="text-xs font-medium uppercase tracking-wide text-ink-subtle">Attendance</div>
              <div className="mt-1.5 text-2xl font-bold text-emerald-600">
                {presentCount}/{attendanceRows.length}
              </div>
              <div className="mt-1 text-xs text-ink-muted">Classes attended</div>
            </CardContent>
          </Card>
        </Link>

        <Link href="/student/quizzes" className="block transition-transform hover:-translate-y-0.5">
          <Card className="h-full hover:border-primary-600/40">
            <CardContent className="pt-5">
              <div className="text-xs font-medium uppercase tracking-wide text-ink-subtle">Quizzes</div>
              <div className="mt-1.5 text-2xl font-bold text-primary-600">{pendingQuizzes.length}</div>
              <div className="mt-1 text-xs text-ink-muted">Pending quizzes to attempt</div>
            </CardContent>
          </Card>
        </Link>
      </div>

      {/* Next Class Spotlight */}
      {nextClass && (
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-primary-600/25 bg-primary-600/[0.05] px-5 py-4">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="info">Next Up</Badge>
              {nextClass.kind === 'TEST' && <Badge variant="info">Test</Badge>}
              <span className="text-xs font-medium text-ink-muted">
                {formatIstDay(nextClass.scheduledAt) === todayIst
                  ? 'Today'
                  : formatIstDay(nextClass.scheduledAt)}{' '}
                · {formatIstTime(nextClass.scheduledAt)} IST ({nextClass.durationMinutes} min)
              </span>
            </div>
            <div className="flex flex-wrap items-baseline gap-2">
              <Link
                href={`/student/batches/${nextClass.batch.id}`}
                className="text-base font-semibold text-ink hover:text-primary-600"
              >
                {nextClass.batch.name}
              </Link>
              <span className="text-xs text-ink-muted">with {nextClass.teacher.name}</span>
              {nextClass.topic && (
                <span className="text-sm text-ink-muted">— {nextClass.topic}</span>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Link
              href={`/student/batches/${nextClass.batch.id}`}
              className={buttonVariants({ size: 'sm', variant: 'outline' })}
            >
              Open Batch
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

      {/* Upcoming Schedule */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle>Upcoming Schedule (IST) · {todaysClasses.length} today</CardTitle>
          <Link href="/student/calendar" className="text-xs font-medium text-primary-600 hover:underline">
            Full calendar →
          </Link>
        </CardHeader>
        <CardContent className="p-0">
          {classes.length === 0 ? (
            <p className="py-8 text-center text-sm text-ink-subtle">No upcoming classes scheduled.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date &amp; Time</TableHead>
                  <TableHead>Batch</TableHead>
                  <TableHead>Topic</TableHead>
                  <TableHead>Teacher</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Join</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {classes.map((c) => {
                  const isToday = formatIstDay(c.scheduledAt) === todayIst;
                  return (
                    <TableRow key={c.id}>
                      <TableCell className="font-medium text-ink">
                        {isToday ? 'Today' : formatIstDay(c.scheduledAt)} · {formatIstTime(c.scheduledAt)}
                        <span className="ml-1.5 text-xs font-normal text-ink-subtle">
                          ({c.durationMinutes}m)
                        </span>
                      </TableCell>
                      <TableCell>
                        <Link
                          href={`/student/batches/${c.batch.id}`}
                          className="font-medium text-primary-600 hover:underline"
                        >
                          {c.batch.name}
                        </Link>
                      </TableCell>
                      <TableCell className="max-w-[200px] truncate text-ink-muted" title={c.topic ?? undefined}>
                        {c.kind === 'TEST' && (
                          <Badge variant="info" className="mr-1.5">
                            Test
                          </Badge>
                        )}
                        {c.topic ?? '—'}
                      </TableCell>
                      <TableCell>{c.teacher.name}</TableCell>
                      <TableCell>
                        <ClassStatusBadge status={c.status} scheduledAt={c.scheduledAt} />
                      </TableCell>
                      <TableCell>
                        <JoinMeetButton
                          classId={c.id}
                          scheduledAtIso={c.scheduledAt.toISOString()}
                          durationMinutes={c.durationMinutes}
                          hasJoinUrl={Boolean(c.joinUrl)}
                          initialOpen={
                            Boolean(c.joinUrl) &&
                            isJoinWindowOpen(c.scheduledAt, c.durationMinutes, now)
                          }
                        />
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* Pending Quizzes + Rate Recent Classes */}
      {(unratedClasses.length > 0 || pendingQuizzes.length > 0) && (
        <div className="grid gap-6 lg:grid-cols-2">
          {pendingQuizzes.length > 0 && (
            <Card>
              <CardHeader className="flex flex-row items-center justify-between">
                <CardTitle>Quizzes to attempt ({pendingQuizzes.length})</CardTitle>
                <Link href="/student/quizzes" className="text-xs font-medium text-primary-600 hover:underline">
                  All quizzes →
                </Link>
              </CardHeader>
              <CardContent className="space-y-2 text-sm">
                {pendingQuizzes.map((q) => (
                  <Link
                    key={q.id}
                    href={`/student/quizzes/${q.id}`}
                    className="flex items-center justify-between rounded-lg border border-line px-3.5 py-2.5 transition hover:border-primary-600/40 hover:bg-surface-muted/50"
                  >
                    <div>
                      <div className="font-medium text-ink">{q.title}</div>
                      <div className="text-xs text-ink-subtle">{q.batch.name}</div>
                    </div>
                    <Badge variant="info">Start →</Badge>
                  </Link>
                ))}
              </CardContent>
            </Card>
          )}

          {unratedClasses.length > 0 && (
            <Card>
              <CardHeader className="flex flex-row items-center justify-between">
                <CardTitle>Rate recent classes ({unratedClasses.length})</CardTitle>
                <Link href="/student/history" className="text-xs font-medium text-primary-600 hover:underline">
                  Go to history →
                </Link>
              </CardHeader>
              <CardContent className="space-y-2 text-sm">
                {unratedClasses.map((c) => (
                  <Link
                    key={c.id}
                    href="/student/history"
                    className="flex items-center justify-between rounded-lg border border-line px-3.5 py-2.5 transition hover:border-primary-600/40 hover:bg-surface-muted/50"
                  >
                    <div>
                      <div className="font-medium text-ink">{c.batch.name}</div>
                      <div className="text-xs text-ink-subtle">
                        {formatIstDay(c.scheduledAt)} · {formatIstTime(c.scheduledAt)}
                      </div>
                    </div>
                    <Badge variant="warning">Rate ★</Badge>
                  </Link>
                ))}
              </CardContent>
            </Card>
          )}
        </div>
      )}

      {/* Fully Clickable Enrolled Batch Cards */}
      {memberships.length > 0 && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle>My Enrolled Batches ({memberships.length})</CardTitle>
            <Link href="/student/courses" className="text-xs font-medium text-primary-600 hover:underline">
              Browse courses →
            </Link>
          </CardHeader>
          <CardContent>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {memberships.map((m) => {
                const nextBatchCls = m.batch.classes[0];
                return (
                  <Link
                    key={m.batch.id}
                    href={`/student/batches/${m.batch.id}`}
                    className="group flex flex-col justify-between rounded-xl border border-line bg-surface p-4 transition-all hover:-translate-y-0.5 hover:border-primary-600/40 hover:bg-surface-muted/30 hover:shadow-sm"
                  >
                    <div className="space-y-1.5">
                      <div className="flex items-start justify-between gap-2">
                        <span className="font-semibold text-ink group-hover:text-primary-600">
                          {m.batch.name}
                        </span>
                        <Badge variant="neutral">{m.batch.durationMinutes}m</Badge>
                      </div>
                      <div className="text-xs text-ink-muted">Teacher: {m.batch.teacher.name}</div>
                      <p className="text-xs text-ink-subtle">
                        {nextBatchCls
                          ? `Next: ${
                              formatIstDay(nextBatchCls.scheduledAt) === todayIst
                                ? 'Today'
                                : formatIstDay(nextBatchCls.scheduledAt)
                            } · ${formatIstTime(nextBatchCls.scheduledAt)}`
                          : 'No upcoming class scheduled'}
                      </p>
                    </div>

                    <div className="mt-4 flex items-center justify-between border-t border-line pt-2.5 text-xs font-medium text-ink-subtle group-hover:text-primary-600">
                      <span>Classes, files, quizzes &amp; doubts</span>
                      <span>→</span>
                    </div>
                  </Link>
                );
              })}
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
