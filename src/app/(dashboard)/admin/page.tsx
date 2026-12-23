import Link from 'next/link';
import { DeliveryStatus, Role } from '@prisma/client';
import { prisma } from '@/modules/platform/prisma';
import { activityBadge, resolveActivityLabels } from '@/modules/platform/activity-format';
import { isJoinWindowOpen } from '@/modules/meetings/join-window';
import { JoinMeetButton } from '@/components/join-meet-button';
import { formatIstDay, formatIstTime } from '@/shared/ist';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge, ClassStatusBadge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { buttonVariants } from '@/components/ui/button';

export const dynamic = 'force-dynamic';

export default async function AdminDashboardPage() {
  const now = new Date();
  const todayIst = formatIstDay(now);

  const [
    upcomingClasses,
    pendingReschedules,
    batchCount,
    studentCount,
    teacherCount,
    unverifiedGuardians,
    pendingInvites,
    failedDeliveries,
    stagedRecordings,
    newDemos,
    recentActivity,
  ] = await Promise.all([
    prisma.class.findMany({
      where: { status: 'SCHEDULED', scheduledAt: { gte: now } },
      include: { batch: { select: { id: true, name: true } }, teacher: { select: { name: true } } },
      orderBy: { scheduledAt: 'asc' },
      take: 20,
    }),
    prisma.rescheduleRequest.count({ where: { status: 'PENDING' } }),
    prisma.batch.count({ where: { archivedAt: null } }),
    prisma.user.count({ where: { role: Role.STUDENT, isActive: true, deletedAt: null } }),
    prisma.user.count({ where: { role: Role.TEACHER, isActive: true, deletedAt: null } }),
    prisma.guardianStudent.count({ where: { verifiedAt: null } }),
    prisma.user.count({ where: { isActive: true, deletedAt: null, passwordHash: null } }),
    prisma.delivery.count({ where: { status: DeliveryStatus.FAILED } }),
    prisma.class.count({
      where: { recordingStatus: 'STAGED', recordingStagingKey: { not: null }, driveRecordingUrl: null },
    }),
    prisma.demoRequest.findMany({
      where: { status: 'NEW' },
      orderBy: { createdAt: 'desc' },
      take: 8,
    }),
    prisma.auditLog.findMany({
      include: { actor: { select: { name: true, role: true } } },
      orderBy: { createdAt: 'desc' },
      take: 8,
    }),
  ]);

  const activityLabels = await resolveActivityLabels(recentActivity);

  const todaysClasses = upcomingClasses.filter((c) => formatIstDay(c.scheduledAt) === todayIst);

  const tasks = [
    {
      label: 'Pending reschedule requests',
      count: pendingReschedules,
      href: '/admin/reschedules',
      tone: 'warning' as const,
    },
    {
      label: 'New demo leads',
      count: newDemos.length,
      href: '/admin/demos',
      tone: 'info' as const,
    },
    {
      label: 'Unverified guardian links',
      count: unverifiedGuardians,
      href: '/admin/agreement',
      tone: 'warning' as const,
    },
    {
      label: 'Pending password invites',
      count: pendingInvites,
      href: '/admin/onboarding',
      tone: 'neutral' as const,
    },
    {
      label: 'Failed queue deliveries',
      count: failedDeliveries,
      href: '/admin/queues?tab=failed',
      tone: 'danger' as const,
    },
    {
      label: 'Staged videos awaiting YouTube upload',
      count: stagedRecordings,
      href: '/admin/queues?tab=recordings',
      tone: 'warning' as const,
    },
  ];

  const openTasks = tasks.filter((t) => t.count > 0);
  const totalOpenTasks = openTasks.reduce((sum, t) => sum + t.count, 0);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Admin Overview"
        description="Live schedule, action items, batches, and activity across AlmaED."
        action={
          <div className="flex flex-wrap gap-2">
            <Link href="/admin/queues" className={buttonVariants({ variant: 'outline', size: 'sm' })}>
              Jobs &amp; Queues
            </Link>
            <Link href="/admin/students" className={buttonVariants({ variant: 'secondary', size: 'sm' })}>
              + Student
            </Link>
            <Link href="/admin/teachers" className={buttonVariants({ variant: 'secondary', size: 'sm' })}>
              + Teacher
            </Link>
            <Link href="/admin/batches" className={buttonVariants({ variant: 'primary', size: 'sm' })}>
              + Batch
            </Link>
          </div>
        }
      />

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Link href="/admin/calendar" className="block transition-transform hover:-translate-y-0.5">
          <Card className="h-full hover:border-primary-600/40">
            <CardContent className="pt-5">
              <div className="text-xs font-medium uppercase tracking-wide text-ink-subtle">Today&apos;s Classes</div>
              <div className="mt-1.5 text-2xl font-bold text-primary-600">{todaysClasses.length}</div>
              <div className="mt-1 text-xs text-ink-muted">{upcomingClasses.length} scheduled upcoming</div>
            </CardContent>
          </Card>
        </Link>

        <Link href="/admin/batches" className="block transition-transform hover:-translate-y-0.5">
          <Card className="h-full hover:border-primary-600/40">
            <CardContent className="pt-5">
              <div className="text-xs font-medium uppercase tracking-wide text-ink-subtle">Active Batches</div>
              <div className="mt-1.5 text-2xl font-bold text-ink">{batchCount}</div>
              <div className="mt-1 text-xs text-ink-muted">Live coaching groups</div>
            </CardContent>
          </Card>
        </Link>

        <Link href="/admin/students" className="block transition-transform hover:-translate-y-0.5">
          <Card className="h-full hover:border-primary-600/40">
            <CardContent className="pt-5">
              <div className="text-xs font-medium uppercase tracking-wide text-ink-subtle">Active Students</div>
              <div className="mt-1.5 text-2xl font-bold text-ink">{studentCount}</div>
              <div className="mt-1 text-xs text-ink-muted">Enrolled learners</div>
            </CardContent>
          </Card>
        </Link>

        <Link href="/admin/teachers" className="block transition-transform hover:-translate-y-0.5">
          <Card className="h-full hover:border-primary-600/40">
            <CardContent className="pt-5">
              <div className="text-xs font-medium uppercase tracking-wide text-ink-subtle">Active Teachers</div>
              <div className="mt-1.5 text-2xl font-bold text-success">{teacherCount}</div>
              <div className="mt-1 text-xs text-ink-muted">Teaching faculty</div>
            </CardContent>
          </Card>
        </Link>
      </div>

      {/* Next Scheduled Classes — prioritized at top */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <CardTitle>Next Scheduled Classes (IST) · {todaysClasses.length} today</CardTitle>
            {todaysClasses.length === 0 && upcomingClasses.length > 0 && (
              <Badge variant="neutral">{upcomingClasses.length} upcoming</Badge>
            )}
          </div>
          <Link href="/admin/calendar" className="text-xs font-medium text-primary-600 hover:underline">
            Full calendar →
          </Link>
        </CardHeader>
        <CardContent className="p-0">
          {upcomingClasses.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-2 py-8 text-center">
              <p className="text-sm font-medium text-ink">No upcoming classes scheduled.</p>
              <Link href="/admin/calendar" className="text-xs font-medium text-primary-600 hover:underline">
                Schedule a class on the calendar
              </Link>
            </div>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Date &amp; Time</TableHead>
                  <TableHead>Batch</TableHead>
                  <TableHead>Topic</TableHead>
                  <TableHead>Teacher</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Link</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {upcomingClasses.map((c) => {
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
                          href={`/admin/batches/${c.batch.id}`}
                          className="font-medium text-primary-600 hover:underline"
                        >
                          {c.batch.name}
                        </Link>
                      </TableCell>
                      <TableCell className="max-w-[200px] truncate text-ink-muted" title={c.topic ?? undefined}>
                        {c.topic || '—'}
                      </TableCell>
                      <TableCell>{c.teacher.name}</TableCell>
                      <TableCell>
                        <ClassStatusBadge status={c.status} scheduledAt={c.scheduledAt} />
                      </TableCell>
                      <TableCell>
                        {c.status === 'SCHEDULED' ? (
                          <JoinMeetButton
                            classId={c.id}
                            scheduledAtIso={c.scheduledAt.toISOString()}
                            durationMinutes={c.durationMinutes}
                            hasJoinUrl={Boolean(c.joinUrl)}
                            initialOpen={
                              Boolean(c.joinUrl) && isJoinWindowOpen(c.scheduledAt, c.durationMinutes, now)
                            }
                          />
                        ) : (
                          <span className="text-ink-subtle">—</span>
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

      {/* Needs attention + Recent Activity */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle className="flex items-center gap-2">
              <span>Needs attention</span>
              {totalOpenTasks > 0 && <Badge variant="warning">{totalOpenTasks}</Badge>}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            {openTasks.length === 0 ? (
              <p className="py-6 text-center text-ink-muted">All caught up — nothing pending right now.</p>
            ) : (
              openTasks.map((t) => (
                <Link
                  key={t.href + t.label}
                  href={t.href}
                  className="flex items-center justify-between rounded-lg border border-line px-3.5 py-2.5 transition-colors hover:bg-surface-muted/60"
                >
                  <span className="font-medium text-ink">{t.label}</span>
                  <Badge variant={t.tone}>{t.count}</Badge>
                </Link>
              ))
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle>Recent activity</CardTitle>
            <Link href="/admin/activity" className="text-xs font-medium text-primary-600 hover:underline">
              View all →
            </Link>
          </CardHeader>
          <CardContent className="space-y-2 text-xs">
            {recentActivity.length === 0 ? (
              <p className="py-6 text-center text-sm text-ink-muted">No recent activity logged.</p>
            ) : (
              recentActivity.map((a) => {
                const { label, href } = activityLabels.get(a) ?? { label: a.kind, href: null };
                const badge = activityBadge(a.kind);
                const content = (
                  <div className="flex items-start justify-between gap-3 rounded-lg border border-line px-3 py-2.5 transition-colors hover:bg-surface-muted/40">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-center gap-2">
                        <Badge variant={badge.variant}>{badge.label}</Badge>
                        <span className="truncate font-medium text-ink" title={label}>
                          {label}
                        </span>
                      </div>
                      <div className="truncate text-ink-subtle">
                        {a.actor ? `${a.actor.name} (${a.actor.role})` : 'System'} · {formatIstDay(a.createdAt)}
                      </div>
                    </div>
                    <span className="flex-none whitespace-nowrap text-ink-subtle">
                      {formatIstTime(a.createdAt)}
                    </span>
                  </div>
                );

                return href ? (
                  <Link key={a.id} href={href} className="block">
                    {content}
                  </Link>
                ) : (
                  <div key={a.id}>{content}</div>
                );
              })
            )}
          </CardContent>
        </Card>
      </div>

      {/* New Demo Requests */}
      {newDemos.length > 0 && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle>New Demo Requests ({newDemos.length})</CardTitle>
            <Link href="/admin/demos" className="text-xs font-medium text-primary-600 hover:underline">
              Manage demos →
            </Link>
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Student</TableHead>
                  <TableHead>Phone</TableHead>
                  <TableHead>Grade</TableHead>
                  <TableHead>Preferred Slot</TableHead>
                  <TableHead>Status</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {newDemos.map((d) => (
                  <TableRow key={d.id}>
                    <TableCell className="font-medium text-ink">{d.studentName}</TableCell>
                    <TableCell>{d.phone}</TableCell>
                    <TableCell>{d.grade ?? '—'}</TableCell>
                    <TableCell>
                      {d.slot ? `${formatIstDay(d.slot)} · ${formatIstTime(d.slot)}` : 'Call requested'}
                    </TableCell>
                    <TableCell>
                      <Badge variant="info">{d.status}</Badge>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
