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
import { Badge } from '@/components/ui/badge';
import { buttonVariants } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

export default async function GuardianDashboardPage() {
  const session = await auth();
  if (!session?.user) redirect('/login');

  const now = new Date();
  const todayIst = formatIstDay(now);

  // DPDP gate: only show children with verified guardian links (verifiedAt IS NOT NULL).
  const links = await prisma.guardianStudent.findMany({
    where: { guardianId: session.user.id, verifiedAt: { not: null } },
    include: {
      student: {
        select: {
          id: true,
          name: true,
          attendance: { select: { status: true } },
          consentsAsStudent: { where: { withdrawnAt: null, purpose: 'CLASSES' }, select: { id: true } },
          progressReports: { orderBy: { month: 'desc' }, take: 1 },
          batchMemberships: {
            include: {
              batch: {
                include: {
                  classes: {
                    where: { status: 'SCHEDULED', scheduledAt: { gte: now } },
                    orderBy: { scheduledAt: 'asc' },
                    take: 5,
                  },
                },
              },
            },
          },
        },
      },
    },
  });

  const totalUpcoming = links.reduce(
    (sum, l) => sum + l.student.batchMemberships.reduce((bs, m) => bs + m.batch.classes.length, 0),
    0,
  );
  const missingConsentCount = links.filter((l) => l.student.consentsAsStudent.length === 0).length;

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Welcome, ${session.user.name}`}
        description="Upcoming classes, attendance, consents, and progress reports for your verified children."
        action={
          <div className="flex flex-wrap gap-2">
            <Link href="/guardian/calendar" className={buttonVariants({ variant: 'secondary', size: 'sm' })}>
              Family Calendar
            </Link>
            <Link href="/guardian/consents" className={buttonVariants({ variant: 'primary', size: 'sm' })}>
              Consents
            </Link>
          </div>
        }
      />

      {missingConsentCount > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warning/40 bg-warning-soft px-4 py-3 text-xs">
          <span className="font-medium text-ink">
            Action needed: {missingConsentCount} verified child{missingConsentCount === 1 ? ' is' : 'ren are'} missing required DPDP class consent.
          </span>
          <Link href="/guardian/consents" className={buttonVariants({ variant: 'primary', size: 'sm' })}>
            Review &amp; Give Consent
          </Link>
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Card>
          <CardContent>
            <div className="text-xs font-medium uppercase tracking-wide text-ink-subtle">Verified Children</div>
            <div className="mt-1.5 text-2xl font-bold text-ink">{links.length}</div>
          </CardContent>
        </Card>
        <Link href="/guardian/calendar" className="block transition-transform hover:-translate-y-0.5">
          <Card className="h-full hover:border-primary-600/40">
            <CardContent>
              <div className="text-xs font-medium uppercase tracking-wide text-ink-subtle">Upcoming Classes</div>
              <div className="mt-1.5 text-2xl font-bold text-primary-600">{totalUpcoming}</div>
            </CardContent>
          </Card>
        </Link>
      </div>

      {links.length === 0 ? (
        <Card>
          <CardContent>
            <p className="py-6 text-center text-sm text-ink-subtle">
              No verified students linked to this guardian account yet.
            </p>
          </CardContent>
        </Card>
      ) : (
        links.map(({ student, relationship }) => {
          const classes = student.batchMemberships
            .flatMap((m) => m.batch.classes.map((c) => ({ ...c, batchName: m.batch.name })))
            .sort((a, b) => a.scheduledAt.getTime() - b.scheduledAt.getTime());
          const presentCount = student.attendance.filter((a) => isPresentStatus(a.status)).length;
          const latestReport = student.progressReports[0];

          return (
            <Card key={student.id}>
              <CardHeader>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <CardTitle>{student.name}</CardTitle>
                    {relationship && <Badge variant="neutral">{relationship}</Badge>}
                    <Badge variant="info">
                      Attendance: {presentCount}/{student.attendance.length}
                    </Badge>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 text-xs">
                    <Link href="/guardian/reports" className="rounded-md border border-line bg-surface px-2.5 py-1 font-medium text-ink-muted hover:text-ink">
                      Reports
                    </Link>
                    <Link href="/guardian/consents" className="rounded-md border border-line bg-surface px-2.5 py-1 font-medium text-primary-600 hover:bg-surface-muted">
                      Consents
                    </Link>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-4">
                {latestReport && (
                  <div className="rounded-lg border border-line bg-surface-muted/40 p-3 text-xs">
                    <div className="mb-1 flex items-center justify-between font-semibold text-ink">
                      <span>Latest report ({latestReport.month})</span>
                      <Link href="/guardian/reports" className="text-primary-600 hover:underline">
                        All reports
                      </Link>
                    </div>
                    <p className="line-clamp-2 text-ink-muted">{latestReport.body}</p>
                  </div>
                )}

                {classes.length === 0 ? (
                  <p className="py-2 text-sm text-ink-subtle">No upcoming classes.</p>
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Batch</TableHead>
                        <TableHead>Date &amp; Time (IST)</TableHead>
                        <TableHead>Join</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {classes.map((c) => {
                        const isToday = formatIstDay(c.scheduledAt) === todayIst;
                        return (
                          <TableRow key={c.id}>
                            <TableCell className="font-medium text-ink">{c.batchName}</TableCell>
                            <TableCell>
                              {isToday ? 'Today' : formatIstDay(c.scheduledAt)} · {formatIstTime(c.scheduledAt)}
                            </TableCell>
                            <TableCell>
                              <JoinMeetButton
                                classId={c.id}
                                scheduledAtIso={c.scheduledAt.toISOString()}
                                durationMinutes={60}
                                hasJoinUrl={Boolean(c.joinUrl)}
                                initialOpen={Boolean(c.joinUrl) && isJoinWindowOpen(c.scheduledAt, 60, now)}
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
          );
        })
      )}
    </div>
  );
}
