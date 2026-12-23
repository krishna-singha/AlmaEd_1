import Link from 'next/link';
import { redirect } from 'next/navigation';
import { auth } from '@/modules/identity/auth';
import { prisma } from '@/modules/platform/prisma';
import { isJoinWindowOpen } from '@/modules/meetings/join-window';
import { JoinMeetButton } from '@/components/join-meet-button';
import { formatIstDay, formatIstTime } from '@/shared/ist';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { buttonVariants } from '@/components/ui/button';
import { Badge, ClassStatusBadge } from '@/components/ui/badge';

export const dynamic = 'force-dynamic';

export default async function TeacherDashboardPage() {
  const session = await auth();
  if (!session?.user) redirect('/login');

  const now = new Date();
  const todayIst = formatIstDay(now);
  const weekAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000);

  const [classes, batches, needsAttendanceCount] = await Promise.all([
    prisma.class.findMany({
      where: {
        OR: [
          { teacherId: session.user.id },
          { batch: { coTeachers: { some: { teacherId: session.user.id } } } },
        ],
        status: 'SCHEDULED',
        scheduledAt: { gte: now },
      },
      include: {
        batch: { select: { id: true, name: true } },
        _count: { select: { materials: true } },
      },
      orderBy: { scheduledAt: 'asc' },
      take: 15,
    }),
    prisma.batch.findMany({
      where: {
        archivedAt: null,
        OR: [{ teacherId: session.user.id }, { coTeachers: { some: { teacherId: session.user.id } } }],
      },
      include: {
        _count: { select: { students: true } },
        classes: {
          where: { status: 'SCHEDULED', scheduledAt: { gte: now } },
          orderBy: { scheduledAt: 'asc' },
          take: 1,
          select: { scheduledAt: true, topic: true, kind: true },
        },
      },
      orderBy: { name: 'asc' },
    }),
    prisma.class.count({
      where: {
        OR: [
          { teacherId: session.user.id },
          { batch: { coTeachers: { some: { teacherId: session.user.id } } } },
        ],
        scheduledAt: { gte: weekAgo, lt: now },
        status: { in: ['SCHEDULED', 'COMPLETED'] },
        attendance: { none: {} },
      },
    }),
  ]);

  const todaysClasses = classes.filter((c) => formatIstDay(c.scheduledAt) === todayIst);
  const totalStudents = batches.reduce((sum, b) => sum + b._count.students, 0);
  const nextClass = classes[0] ?? null;

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Welcome, ${session.user.name}`}
        description="Your upcoming classes, prep materials, batches, and attendance."
        action={
          <div className="flex flex-wrap gap-2">
            <Link href="/teacher/classes" className={buttonVariants({ variant: 'secondary', size: 'sm' })}>
              Classes &amp; Attendance
            </Link>
            <Link href="/teacher/recordings" className={buttonVariants({ variant: 'secondary', size: 'sm' })}>
              Recordings &amp; Notes
            </Link>
            <Link href="/teacher/availability" className={buttonVariants({ variant: 'primary', size: 'sm' })}>
              Set Availability
            </Link>
          </div>
        }
      />

      {/* KPI Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Link href="/teacher/calendar" className="block transition-transform hover:-translate-y-0.5">
          <Card className="h-full hover:border-primary-600/40">
            <CardContent className="pt-5">
              <div className="text-xs font-medium uppercase tracking-wide text-ink-subtle">Today&apos;s Classes</div>
              <div className="mt-1.5 text-2xl font-bold text-ink">{todaysClasses.length}</div>
              <div className="mt-1 text-xs text-ink-muted">{classes.length} upcoming total</div>
            </CardContent>
          </Card>
        </Link>

        <Link href="/teacher/classes" className="block transition-transform hover:-translate-y-0.5">
          <Card className="h-full hover:border-primary-600/40">
            <CardContent className="pt-5">
              <div className="text-xs font-medium uppercase tracking-wide text-ink-subtle">Active Batches</div>
              <div className="mt-1.5 text-2xl font-bold text-primary-600">{batches.length}</div>
              <div className="mt-1 text-xs text-ink-muted">{totalStudents} enrolled students</div>
            </CardContent>
          </Card>
        </Link>

        <Link href="/teacher/classes" className="block transition-transform hover:-translate-y-0.5">
          <Card className="h-full hover:border-primary-600/40">
            <CardContent className="pt-5">
              <div className="text-xs font-medium uppercase tracking-wide text-ink-subtle">Needs Attendance</div>
              <div className="mt-1.5 text-2xl font-bold text-warning">{needsAttendanceCount}</div>
              <div className="mt-1 text-xs text-ink-muted">Classes in last 7 days</div>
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
                href={`/teacher/batches/${nextClass.batch.id}`}
                className="text-base font-semibold text-ink hover:text-primary-600"
              >
                {nextClass.batch.name}
              </Link>
              {nextClass.topic && (
                <span className="text-sm text-ink-muted">— {nextClass.topic}</span>
              )}
            </div>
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

      {/* Upcoming Schedule */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <CardTitle>Upcoming Schedule (IST) · {todaysClasses.length} today</CardTitle>
          <Link href="/teacher/calendar" className="text-xs font-medium text-primary-600 hover:underline">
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
                  <TableHead>Status</TableHead>
                  <TableHead>Actions</TableHead>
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
                          href={`/teacher/batches/${c.batch.id}`}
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
                      <TableCell>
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
                            initialOpen={
                              Boolean(c.joinUrl) &&
                              isJoinWindowOpen(c.scheduledAt, c.durationMinutes, now)
                            }
                          />
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* Fully Clickable Batch Cards */}
      {batches.length > 0 && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle>Your Batches ({batches.length})</CardTitle>
            <Link href="/teacher/classes" className="text-xs font-medium text-primary-600 hover:underline">
              Mark attendance &amp; notes →
            </Link>
          </CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {batches.map((b) => {
              const nextBatchCls = b.classes[0];
              return (
                <Link
                  key={b.id}
                  href={`/teacher/batches/${b.id}`}
                  className="group flex flex-col justify-between rounded-xl border border-line bg-surface p-4 transition-all hover:-translate-y-0.5 hover:border-primary-600/40 hover:bg-surface-muted/30 hover:shadow-sm"
                >
                  <div className="space-y-2">
                    <div className="flex items-start justify-between gap-2">
                      <span className="font-semibold text-ink group-hover:text-primary-600">
                        {b.name}
                      </span>
                      <Badge variant="neutral">
                        {b._count.students} student{b._count.students === 1 ? '' : 's'}
                      </Badge>
                    </div>
                    <p className="text-xs text-ink-muted">
                      {nextBatchCls
                        ? `Next: ${
                            formatIstDay(nextBatchCls.scheduledAt) === todayIst
                              ? 'Today'
                              : formatIstDay(nextBatchCls.scheduledAt)
                          } · ${formatIstTime(nextBatchCls.scheduledAt)}`
                        : `${b.durationMinutes} min session · No upcoming class`}
                    </p>
                  </div>

                  <div className="mt-4 flex items-center justify-between border-t border-line pt-2.5 text-xs font-medium text-ink-subtle group-hover:text-primary-600">
                    <span>Attendance, files, quizzes &amp; recordings</span>
                    <span>→</span>
                  </div>
                </Link>
              );
            })}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
