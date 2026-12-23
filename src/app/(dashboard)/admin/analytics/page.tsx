import Link from 'next/link';
import { DeliveryChannel, DeliveryStatus, DemoStatus, Role } from '@prisma/client';
import { prisma } from '@/modules/platform/prisma';
import { isPresentStatus } from '@/modules/learning/attendance';
import { formatIstDay, fromIstDateTime, istMonthKey } from '@/shared/ist';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';

export const dynamic = 'force-dynamic';

type RangeKey = '30d' | '90d' | '6m' | 'all';

const RANGES: Array<{ key: RangeKey; label: string; days: number | null }> = [
  { key: '30d', label: 'Last 30 days', days: 30 },
  { key: '90d', label: 'Last 90 days', days: 90 },
  { key: '6m', label: 'Last 6 months', days: 180 },
  { key: 'all', label: 'All time', days: null },
];

function pickRange(raw: string | undefined): RangeKey {
  if (raw === '30d' || raw === '90d' || raw === '6m' || raw === 'all') return raw;
  return '90d';
}

function recentMonthKeys(now: Date, count: number): string[] {
  const cur = istMonthKey(now);
  const [yStr, mStr] = cur.split('-');
  let y = Number(yStr);
  let m = Number(mStr);
  const out: string[] = [];
  for (let i = 0; i < count; i += 1) {
    out.unshift(`${y}-${String(m).padStart(2, '0')}`);
    m -= 1;
    if (m === 0) {
      m = 12;
      y -= 1;
    }
  }
  return out;
}

function monthShortLabel(ym: string): string {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y ?? 2026, (m ?? 1) - 1, 15));
  return new Intl.DateTimeFormat('en-IN', { month: 'short', year: '2-digit' }).format(d);
}

function formatInr(amount: number): string {
  return `₹${Math.round(amount).toLocaleString('en-IN')}`;
}

export default async function AdminAnalyticsPage({
  searchParams,
}: {
  searchParams: Promise<{ range?: string }>;
}) {
  const sp = await searchParams;
  const rangeKey = pickRange(sp.range);
  const rangeCfg = RANGES.find((r) => r.key === rangeKey) ?? RANGES[1]!;

  const now = new Date();
  const since = rangeCfg.days !== null ? new Date(now.getTime() - rangeCfg.days * 86_400_000) : null;
  const months6 = recentMonthKeys(now, 6);
  const sixMonthsStart = fromIstDateTime(`${months6[0]}-01`, '00:00');

  const [
    studentCount,
    teacherCount,
    verifiedGuardianCount,
    activeBatches,
    classesInRange,
    classes6m,
    demoGroups,
    feedbackRows,
    teachers,
    attendanceInRange,
    quizAttemptCount,
    quizAttemptsSample,
    homeworkTotal,
    homeworkGraded,
    doubtCount,
    transcriptReadyCount,
    emailSentCount,
    emailFailedCount,
  ] = await Promise.all([
    prisma.user.count({ where: { role: Role.STUDENT, isActive: true, deletedAt: null } }),
    prisma.user.count({ where: { role: Role.TEACHER, isActive: true, deletedAt: null } }),
    prisma.guardianStudent.count({ where: { verifiedAt: { not: null } } }),
    prisma.batch.findMany({
      where: { archivedAt: null },
      select: { id: true, _count: { select: { students: true } } },
    }),
    prisma.class.findMany({
      where: since ? { scheduledAt: { gte: since } } : undefined,
      select: {
        id: true,
        teacherId: true,
        status: true,
        scheduledAt: true,
        durationMinutes: true,
        note: { select: { classId: true } },
        _count: { select: { attendance: true } },
      },
    }),
    prisma.class.findMany({
      where: { scheduledAt: { gte: sixMonthsStart } },
      select: {
        status: true,
        scheduledAt: true,
        attendance: { select: { status: true } },
      },
    }),
    prisma.demoRequest.groupBy({
      by: ['status'],
      where: since ? { createdAt: { gte: since } } : undefined,
      _count: { _all: true },
    }),
    prisma.classFeedback.findMany({
      where: since ? { createdAt: { gte: since } } : undefined,
      select: {
        stars: true,
        comment: true,
        createdAt: true,
        student: { select: { name: true } },
        class: { select: { teacherId: true, batch: { select: { name: true } } } },
      },
      orderBy: { createdAt: 'desc' },
    }),
    prisma.user.findMany({
      where: { role: Role.TEACHER, isActive: true, deletedAt: null },
      select: {
        id: true,
        name: true,
        payRate: { select: { perClass: true } },
        _count: {
          select: {
            teachingBatches: { where: { archivedAt: null } },
            coTeaching: true,
          },
        },
      },
      orderBy: { name: 'asc' },
    }),
    prisma.attendance.findMany({
      where: since ? { class: { scheduledAt: { gte: since } } } : undefined,
      select: {
        status: true,
        studentId: true,
        student: { select: { id: true, name: true, email: true } },
      },
    }),
    prisma.quizAttempt.count({
      where: since ? { createdAt: { gte: since } } : undefined,
    }),
    prisma.quizAttempt.findMany({
      where: since ? { createdAt: { gte: since } } : undefined,
      select: { score: true, total: true },
      take: 500,
    }),
    prisma.homeworkSubmission.count({
      where: since ? { submittedAt: { gte: since } } : undefined,
    }),
    prisma.homeworkSubmission.count({
      where: {
        markedAt: { not: null },
        ...(since ? { submittedAt: { gte: since } } : {}),
      },
    }),
    prisma.doubtMessage.count({
      where: since ? { createdAt: { gte: since } } : undefined,
    }),
    prisma.classTranscript.count({
      where: {
        status: 'READY',
        ...(since ? { updatedAt: { gte: since } } : {}),
      },
    }),
    prisma.delivery.count({
      where: {
        channel: DeliveryChannel.EMAIL,
        status: DeliveryStatus.SENT,
        ...(since ? { createdAt: { gte: since } } : {}),
      },
    }),
    prisma.delivery.count({
      where: {
        channel: DeliveryChannel.EMAIL,
        status: { in: [DeliveryStatus.FAILED, DeliveryStatus.EXPIRED] },
        ...(since ? { createdAt: { gte: since } } : {}),
      },
    }),
  ]);

  // --- Batch composition ---
  const oneToOneBatches = activeBatches.filter((b) => b._count.students <= 1).length;
  const groupBatches = activeBatches.length - oneToOneBatches;

  // --- Class delivery & hours ---
  const completedClasses = classesInRange.filter((c) => c.status === 'COMPLETED');
  const scheduledUpcoming = classesInRange.filter(
    (c) => c.status === 'SCHEDULED' && c.scheduledAt >= now,
  ).length;
  const cancelledClasses = classesInRange.filter((c) => c.status === 'CANCELLED').length;
  const endedClasses = classesInRange.filter(
    (c) => c.status === 'COMPLETED' || (c.status === 'SCHEDULED' && c.scheduledAt < now),
  );
  const missingAttendanceClasses = endedClasses.filter((c) => c._count.attendance === 0).length;
  const teachingHours = Math.round(
    completedClasses.reduce((sum, c) => sum + c.durationMinutes, 0) / 60,
  );
  const deliveryDenominator = completedClasses.length + cancelledClasses;
  const completionRate =
    deliveryDenominator > 0 ? Math.round((completedClasses.length / deliveryDenominator) * 100) : null;

  // --- Attendance ---
  const presentTotal = attendanceInRange.filter((a) => isPresentStatus(a.status)).length;
  const attendancePct =
    attendanceInRange.length > 0 ? Math.round((presentTotal / attendanceInRange.length) * 100) : null;

  // --- Ratings ---
  const ratingCounts = [0, 0, 0, 0, 0];
  let starSum = 0;
  for (const fb of feedbackRows) {
    if (fb.stars >= 1 && fb.stars <= 5) {
      ratingCounts[fb.stars - 1] = (ratingCounts[fb.stars - 1] ?? 0) + 1;
      starSum += fb.stars;
    }
  }
  const avgStars = feedbackRows.length > 0 ? (starSum / feedbackRows.length).toFixed(1) : '—';
  const highSatPct =
    feedbackRows.length > 0
      ? Math.round((((ratingCounts[3] ?? 0) + (ratingCounts[4] ?? 0)) / feedbackRows.length) * 100)
      : null;

  // --- Demo funnel ---
  const demoMap = new Map<DemoStatus, number>();
  for (const g of demoGroups) demoMap.set(g.status, g._count._all);
  const demoTotal = Array.from(demoMap.values()).reduce((a, b) => a + b, 0);
  const demoConverted = demoMap.get(DemoStatus.CONVERTED) ?? 0;
  const demoConvPct = demoTotal > 0 ? Math.round((demoConverted / demoTotal) * 100) : null;

  // --- 6-Month trends ---
  const monthlyStats = months6.map((ym) => {
    const mClasses = classes6m.filter((c) => istMonthKey(c.scheduledAt) === ym);
    const mCompleted = mClasses.filter((c) => c.status === 'COMPLETED').length;
    const mCancelled = mClasses.filter((c) => c.status === 'CANCELLED').length;
    const mAtt = mClasses.flatMap((c) => c.attendance);
    const mAttPct =
      mAtt.length > 0 ? Math.round((mAtt.filter((a) => isPresentStatus(a.status)).length / mAtt.length) * 100) : null;
    return {
      ym,
      label: monthShortLabel(ym),
      completed: mCompleted,
      cancelled: mCancelled,
      attendancePct: mAttPct,
    };
  });

  const maxClassBar = Math.max(
    1,
    ...monthlyStats.map((m) => m.completed + m.cancelled),
  );

  // --- Teacher performance leaderboard ---
  const teacherRows = teachers.map((t) => {
    const tClasses = classesInRange.filter((c) => c.teacherId === t.id);
    const tCompleted = tClasses.filter((c) => c.status === 'COMPLETED');
    const tEnded = tClasses.filter(
      (c) => c.status === 'COMPLETED' || (c.status === 'SCHEDULED' && c.scheduledAt < now),
    );
    const tNotes = tCompleted.filter((c) => Boolean(c.note)).length;
    const tMarkedAtt = tEnded.filter((c) => c._count.attendance > 0).length;
    const tHours = Math.round(tCompleted.reduce((s, c) => s + c.durationMinutes, 0) / 60);
    const tFb = feedbackRows.filter((f) => f.class.teacherId === t.id);
    const tAvgStar =
      tFb.length > 0
        ? (tFb.reduce((s, f) => s + f.stars, 0) / tFb.length).toFixed(1)
        : '—';
    const rate = t.payRate?.perClass ?? null;
    const estEarnings = rate !== null ? rate * tCompleted.length : null;
    const notesPct = tCompleted.length > 0 ? Math.round((tNotes / tCompleted.length) * 100) : null;
    const attPct = tEnded.length > 0 ? Math.round((tMarkedAtt / tEnded.length) * 100) : null;

    return {
      id: t.id,
      name: t.name,
      batches: t._count.teachingBatches + t._count.coTeaching,
      completed: tCompleted.length,
      hours: tHours,
      notesPct,
      attPct,
      avgStar: tAvgStar,
      ratingCount: tFb.length,
      rate,
      estEarnings,
    };
  });

  // --- At-risk students (< 75% attendance with >= 2 sessions marked) ---
  const studentAttMap = new Map<
    string,
    { id: string; name: string; email: string; present: number; total: number }
  >();
  for (const a of attendanceInRange) {
    const cur = studentAttMap.get(a.studentId) ?? {
      id: a.student.id,
      name: a.student.name,
      email: a.student.email,
      present: 0,
      total: 0,
    };
    cur.total += 1;
    if (isPresentStatus(a.status)) cur.present += 1;
    studentAttMap.set(a.studentId, cur);
  }
  const atRiskStudents = Array.from(studentAttMap.values())
    .map((s) => ({
      ...s,
      absent: s.total - s.present,
      pct: Math.round((s.present / s.total) * 100),
    }))
    .filter((s) => s.total >= 2 && s.pct < 75)
    .sort((a, b) => a.pct - b.pct)
    .slice(0, 12);

  // --- Learning engagement ---
  const avgQuizPct =
    quizAttemptsSample.length > 0
      ? Math.round(
          (quizAttemptsSample.reduce(
            (s, a) => s + (a.total > 0 ? a.score / a.total : 0),
            0,
          ) /
            quizAttemptsSample.length) *
            100,
        )
      : null;

  const emailTotal = emailSentCount + emailFailedCount;
  const emailDeliveryPct =
    emailTotal > 0 ? Math.round((emailSentCount / emailTotal) * 100) : null;

  return (
    <div className="space-y-6">
      <PageHeader
        title="Analytics & Operations"
        description="Executive coaching center metrics across class delivery, teacher quality, student attendance, and demo conversion."
        action={
          <div className="flex flex-wrap items-center gap-1 rounded-lg border border-line bg-surface p-1">
            {RANGES.map((r) => (
              <Link
                key={r.key}
                href={`/admin/analytics?range=${r.key}`}
                className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
                  rangeKey === r.key
                    ? 'bg-primary-600 text-white'
                    : 'text-ink-muted hover:bg-surface-muted hover:text-ink'
                }`}
              >
                {r.label}
              </Link>
            ))}
          </div>
        }
      />

      {/* Executive KPI Grid */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">

        <Card>
          <CardContent className="pt-5">
            <div className="text-xs font-medium uppercase tracking-wide text-ink-subtle">
              Class Delivery ({rangeCfg.label})
            </div>
            <div className="mt-1.5 flex items-baseline gap-2">
              <span className="text-2xl font-bold text-ink">
                {completionRate !== null ? `${completionRate}%` : '—'}
              </span>
              <span className="text-xs text-ink-muted">{teachingHours} hrs taught</span>
            </div>
            <div className="mt-1 text-xs text-ink-subtle">
              {completedClasses.length} completed · {scheduledUpcoming} upcoming · {cancelledClasses} cancelled
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-5">
            <div className="text-xs font-medium uppercase tracking-wide text-ink-subtle">
              Student Attendance
            </div>
            <div className="mt-1.5 flex items-baseline gap-2">
              <span className="text-2xl font-bold text-primary-600">
                {attendancePct !== null ? `${attendancePct}%` : '—'}
              </span>
              <span className="text-xs text-ink-muted">
                {presentTotal}/{attendanceInRange.length} marks
              </span>
            </div>
            <div className="mt-1 text-xs text-ink-subtle">
              {missingAttendanceClasses > 0
                ? `${missingAttendanceClasses} ended class(es) missing attendance`
                : 'All ended classes have attendance marked'}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-5">
            <div className="text-xs font-medium uppercase tracking-wide text-ink-subtle">
              Student Satisfaction (CSAT)
            </div>
            <div className="mt-1.5 flex items-baseline gap-2">
              <span className="text-2xl font-bold text-amber-600">{avgStars} ★</span>
              {highSatPct !== null && (
                <span className="text-xs font-medium text-emerald-600">{highSatPct}% positive (4–5★)</span>
              )}
            </div>
            <div className="mt-1 text-xs text-ink-subtle">
              From {feedbackRows.length} student rating{feedbackRows.length === 1 ? '' : 's'}
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-5">
            <div className="text-xs font-medium uppercase tracking-wide text-ink-subtle">
              Demo Lead Conversion
            </div>
            <div className="mt-1.5 flex items-baseline gap-2">
              <span className="text-2xl font-bold text-ink">
                {demoConvPct !== null ? `${demoConvPct}%` : '—'}
              </span>
              <span className="text-xs text-ink-muted">
                {demoConverted} of {demoTotal} leads
              </span>
            </div>
            <div className="mt-1 text-xs text-ink-subtle">
              {demoMap.get(DemoStatus.NEW) ?? 0} new · {demoMap.get(DemoStatus.SCHEDULED) ?? 0} scheduled
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardContent className="pt-5">
            <div className="text-xs font-medium uppercase tracking-wide text-ink-subtle">
              Active Center Roster
            </div>
            <div className="mt-1.5 text-2xl font-bold text-ink">{studentCount} students</div>
            <div className="mt-1 text-xs text-ink-subtle">
              {teacherCount} teachers · {verifiedGuardianCount} verified guardians · {oneToOneBatches} 1:1 / {groupBatches} group batches
            </div>
          </CardContent>
        </Card>
      </div>

      {/* 6-Month Trends */}
      <div className="grid gap-6">
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <CardTitle>6-Month Class Volume &amp; Attendance</CardTitle>
              <div className="flex items-center gap-3 text-[11px] text-ink-muted">
                <span className="inline-flex items-center gap-1">
                  <span className="h-2.5 w-2.5 rounded-sm bg-sky-500" /> Completed
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="h-2.5 w-2.5 rounded-sm bg-rose-400" /> Cancelled
                </span>
              </div>
            </div>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-6 items-end gap-3 pt-4">
              {monthlyStats.map((m) => {
                const compH = m.completed > 0 ? Math.max(6, Math.round((m.completed / maxClassBar) * 120)) : 2;
                const cancH = m.cancelled > 0 ? Math.max(6, Math.round((m.cancelled / maxClassBar) * 120)) : 0;
                return (
                  <div key={m.ym} className="flex flex-col items-center gap-1.5">
                    <div className="flex h-[128px] flex-col justify-end">
                      {cancH > 0 && (
                        <div
                          title={`Cancelled: ${m.cancelled}`}
                          style={{ height: `${cancH}px` }}
                          className="w-7 rounded-t bg-rose-400"
                        />
                      )}
                      <div
                        title={`Completed: ${m.completed}`}
                        style={{ height: `${compH}px` }}
                        className={`w-7 bg-sky-500 ${cancH === 0 ? 'rounded-t' : ''}`}
                      />
                    </div>
                    <div className="text-[11px] font-medium text-ink">{m.label}</div>
                    <div className="text-[10px] text-ink-subtle">
                      {m.completed} cls{m.attendancePct !== null ? ` · ${m.attendancePct}%` : ''}
                    </div>
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Demo Funnel, Rating Distribution & Learning Pulse */}
      <div className="grid gap-6 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle>Demo Lead Pipeline</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {(
              [
                { status: DemoStatus.NEW, label: 'New Leads', color: 'bg-sky-500' },
                { status: DemoStatus.CONTACTED, label: 'Contacted', color: 'bg-indigo-500' },
                { status: DemoStatus.SCHEDULED, label: 'Demo Scheduled', color: 'bg-amber-500' },
                { status: DemoStatus.CONVERTED, label: 'Converted', color: 'bg-emerald-500' },
                { status: DemoStatus.CLOSED, label: 'Closed / Lost', color: 'bg-slate-400' },
              ] as const
            ).map((stage) => {
              const count = demoMap.get(stage.status) ?? 0;
              const pct = demoTotal > 0 ? Math.round((count / demoTotal) * 100) : 0;
              return (
                <div key={stage.status} className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <span className="font-medium text-ink">{stage.label}</span>
                    <span className="text-ink-muted">
                      {count} ({pct}%)
                    </span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-surface-muted">
                    <div className={`h-full ${stage.color}`} style={{ width: `${pct}%` }} />
                  </div>
                </div>
              );
            })}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Rating Distribution</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3">
            {[5, 4, 3, 2, 1].map((star) => {
              const count = ratingCounts[star - 1] ?? 0;
              const pct = feedbackRows.length > 0 ? Math.round((count / feedbackRows.length) * 100) : 0;
              return (
                <div key={star} className="flex items-center gap-2 text-xs">
                  <span className="w-8 font-medium text-ink">{star} ★</span>
                  <div className="h-2 flex-1 overflow-hidden rounded-full bg-surface-muted">
                    <div className="h-full bg-amber-500" style={{ width: `${pct}%` }} />
                  </div>
                  <span className="w-16 text-right text-ink-muted">
                    {count} ({pct}%)
                  </span>
                </div>
              );
            })}
            {feedbackRows.length === 0 && (
              <p className="pt-2 text-xs text-ink-subtle">No student ratings recorded in this period.</p>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Learning &amp; Engagement Pulse</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div className="flex items-center justify-between border-b border-line pb-2">
              <span className="text-ink-muted">Quiz Attempts</span>
              <span className="font-semibold text-ink">
                {quizAttemptCount}
                {avgQuizPct !== null ? ` (avg ${avgQuizPct}%)` : ''}
              </span>
            </div>
            <div className="flex items-center justify-between border-b border-line pb-2">
              <span className="text-ink-muted">Homework Submissions</span>
              <span className="font-semibold text-ink">
                {homeworkTotal} ({homeworkGraded} graded)
              </span>
            </div>
            <div className="flex items-center justify-between border-b border-line pb-2">
              <span className="text-ink-muted">Doubt Chat Messages</span>
              <span className="font-semibold text-ink">{doubtCount}</span>
            </div>
            <div className="flex items-center justify-between border-b border-line pb-2">
              <span className="text-ink-muted">AI Class Reports Ready</span>
              <span className="font-semibold text-ink">{transcriptReadyCount}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-ink-muted">Email Delivery Health</span>
              <Badge variant={emailDeliveryPct === null || emailDeliveryPct >= 90 ? 'success' : 'warning'}>
                {emailDeliveryPct !== null ? `${emailDeliveryPct}% (${emailSentCount}/${emailTotal})` : 'No emails'}
              </Badge>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Teacher Performance Leaderboard */}
      <Card>
        <CardHeader>
          <CardTitle>Teacher Performance &amp; Utilization ({teacherRows.length})</CardTitle>
        </CardHeader>
        <CardContent>
          {teacherRows.length === 0 ? (
            <p className="py-6 text-center text-sm text-ink-subtle">No active teachers.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Teacher</TableHead>
                  <TableHead>Batches</TableHead>
                  <TableHead>Completed</TableHead>
                  <TableHead>Hours</TableHead>
                  <TableHead>Notes %</TableHead>
                  <TableHead>Attendance %</TableHead>
                  <TableHead>Avg Rating</TableHead>
                  <TableHead>Rate (₹/cls)</TableHead>
                  <TableHead>Est. Earnings</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {teacherRows.map((t) => (
                  <TableRow key={t.id}>
                    <TableCell className="font-medium">
                      <Link href={`/admin/teachers/${t.id}`} className="text-primary-600 hover:underline">
                        {t.name}
                      </Link>
                    </TableCell>
                    <TableCell>{t.batches}</TableCell>
                    <TableCell>{t.completed}</TableCell>
                    <TableCell>{t.hours}h</TableCell>
                    <TableCell>
                      {t.notesPct !== null ? (
                        <Badge variant={t.notesPct >= 80 ? 'success' : 'warning'}>{t.notesPct}%</Badge>
                      ) : (
                        '—'
                      )}
                    </TableCell>
                    <TableCell>
                      {t.attPct !== null ? (
                        <Badge variant={t.attPct >= 85 ? 'success' : 'warning'}>{t.attPct}%</Badge>
                      ) : (
                        '—'
                      )}
                    </TableCell>
                    <TableCell>
                      {t.avgStar !== '—' ? `${t.avgStar} ★ (${t.ratingCount})` : '—'}
                    </TableCell>
                    <TableCell>{t.rate !== null ? formatInr(t.rate) : '—'}</TableCell>
                    <TableCell className="font-medium text-ink">
                      {t.estEarnings !== null ? formatInr(t.estEarnings) : '—'}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      {/* At-Risk Students & Recent Feedback */}
      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>At-Risk Students (&lt; 75% Attendance)</CardTitle>
          </CardHeader>
          <CardContent>
            {atRiskStudents.length === 0 ? (
              <p className="py-6 text-center text-sm text-ink-subtle">
                No students below 75% attendance in this period.
              </p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Student</TableHead>
                    <TableHead>Attended</TableHead>
                    <TableHead>Absent</TableHead>
                    <TableHead>Rate</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {atRiskStudents.map((s) => (
                    <TableRow key={s.id}>
                      <TableCell>
                        <Link href={`/admin/students/${s.id}`} className="font-medium text-primary-600 hover:underline">
                          {s.name}
                        </Link>
                      </TableCell>
                      <TableCell>
                        {s.present}/{s.total}
                      </TableCell>
                      <TableCell className="text-danger">{s.absent}</TableCell>
                      <TableCell>
                        <Badge variant="danger">{s.pct}%</Badge>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Recent Student Feedback</CardTitle>
          </CardHeader>
          <CardContent>
            {feedbackRows.length === 0 ? (
              <p className="py-6 text-center text-sm text-ink-subtle">No feedback yet.</p>
            ) : (
              <div className="divide-y divide-line">
                {feedbackRows.slice(0, 6).map((fb, idx) => (
                  <div key={idx} className="space-y-1 py-3 first:pt-0 last:pb-0">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-ink">
                        {fb.student.name} · {fb.class.batch.name}
                      </span>
                      <span className="font-semibold text-amber-600">{fb.stars}/5 ★</span>
                    </div>
                    {fb.comment && <p className="text-xs text-ink-muted">{fb.comment}</p>}
                    <div className="text-[11px] text-ink-subtle">{formatIstDay(fb.createdAt)}</div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
