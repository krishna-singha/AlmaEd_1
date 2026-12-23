import Link from 'next/link';
import { Role } from '@prisma/client';
import { prisma } from '@/modules/platform/prisma';
import { formatIstDay, fromIstDateTime } from '@/shared/ist';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';

const WEEKDAYS_ORDERED = [
  { idx: 1, short: 'Mon' },
  { idx: 2, short: 'Tue' },
  { idx: 3, short: 'Wed' },
  { idx: 4, short: 'Thu' },
  { idx: 5, short: 'Fri' },
  { idx: 6, short: 'Sat' },
  { idx: 0, short: 'Sun' },
];

const inputClass =
  'h-9 rounded-md border border-line-strong bg-surface px-3 text-sm text-ink placeholder:text-ink-subtle focus:border-primary-600 focus:outline-none';

function toMinutes(hm: string): number {
  const [h, m] = hm.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

function formatCompact12(hm: string): string {
  const [hRaw, mRaw] = hm.split(':').map(Number);
  const h = hRaw ?? 0;
  const m = mRaw ?? 0;
  const period = h >= 12 ? 'p' : 'a';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return m === 0 ? `${h12}${period}` : `${h12}:${String(m).padStart(2, '0')}${period}`;
}

function todayIstYmd(): string {
  return formatIstDay(new Date());
}

export default async function AdminAvailabilityPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; day?: string; tab?: string }>;
}) {
  const { q = '', day = '', tab = 'teachers' } = await searchParams;
  const activeRole = tab === 'students' ? 'students' : 'teachers';
  const query = q.trim();
  const filterDay = day !== '' && Number(day) >= 0 && Number(day) <= 6 ? Number(day) : null;
  const todayYmd = todayIstYmd();

  const targetRole = activeRole === 'students' ? Role.STUDENT : Role.TEACHER;

  const [teachers, slots, leaves, upcomingClasses] = await Promise.all([
    prisma.user.findMany({
      where: {
        role: targetRole,
        isActive: true,
        deletedAt: null,
        ...(query ? { name: { contains: query, mode: 'insensitive' } } : {}),
      },
      select: { id: true, name: true },
      orderBy: { name: 'asc' },
    }),
    prisma.availability
      .findMany({
        where: { role: targetRole },
        orderBy: [{ weekday: 'asc' }, { start: 'asc' }],
      })
      .then((rows) =>
        rows.map((r) => ({ id: r.id, teacherId: r.userId, weekday: r.weekday, start: r.start, end: r.end })),
      ),
    prisma.leave
      .findMany({
        where: { role: targetRole, endDate: { gte: todayYmd } },
        include: { user: { select: { id: true, name: true } } },
        orderBy: { startDate: 'asc' },
        take: 50,
      })
      .then((rows) =>
        rows.map((r) => ({
          id: r.id,
          teacherId: r.userId,
          startDate: r.startDate,
          endDate: r.endDate,
          note: r.note,
          teacher: r.user,
        })),
      ),
    prisma.class.findMany({
      where: {
        status: 'SCHEDULED',
        scheduledAt: { gte: fromIstDateTime(todayYmd, '00:00') },
      },
      select: { teacherId: true, scheduledAt: true },
    }),
  ]);

  const slotsByTeacher = new Map<string, typeof slots>();
  for (const s of slots) {
    const arr = slotsByTeacher.get(s.teacherId) ?? [];
    arr.push(s);
    slotsByTeacher.set(s.teacherId, arr);
  }

  const filteredTeachers =
    filterDay !== null
      ? teachers.filter((t) => (slotsByTeacher.get(t.id) ?? []).some((s) => s.weekday === filterDay))
      : teachers;

  const totalMinutes = slots.reduce((sum, s) => sum + Math.max(0, toMinutes(s.end) - toMinutes(s.start)), 0);
  const totalHoursLabel = (totalMinutes / 60).toFixed(1).replace(/\.0$/, '');
  const teachersWithSlots = new Set(slots.map((s) => s.teacherId)).size;

  const leaveConflictsCount = leaves.filter((l) =>
    upcomingClasses.some((c) => {
      if (c.teacherId !== l.teacherId) return false;
      const d = formatIstDay(c.scheduledAt);
      return l.startDate <= d && d <= l.endDate;
    }),
  ).length;

  return (
    <div className="space-y-6">
      <PageHeader
        title={activeRole === 'students' ? 'Student availability & leaves' : 'Teacher availability & leaves'}
        description={`Read-only overview of ${activeRole === 'students' ? 'student-submitted' : 'teacher-submitted'} weekly availability (IST) and upcoming leaves.`}
        action={
          <div className="flex items-center gap-1 rounded-lg border border-line bg-surface p-1 text-xs">
            <Link
              href="/admin/availability?tab=teachers"
              className={`rounded-md px-2.5 py-1 font-medium ${
                activeRole === 'teachers' ? 'bg-primary-600 text-white' : 'text-ink-muted hover:text-ink'
              }`}
            >
              Teachers
            </Link>
            <Link
              href="/admin/availability?tab=students"
              className={`rounded-md px-2.5 py-1 font-medium ${
                activeRole === 'students' ? 'bg-primary-600 text-white' : 'text-ink-muted hover:text-ink'
              }`}
            >
              Students
            </Link>
          </div>
        }
      />

      {/* Summary Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Card>
          <CardContent>
            <div className="text-xs font-medium uppercase tracking-wide text-ink-subtle">Total Weekly Hours</div>
            <div className="mt-1.5 text-2xl font-bold text-ink">{totalHoursLabel} hrs</div>
            <div className="mt-1 text-xs text-ink-muted">{teachersWithSlots} teachers with open slots</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent>
            <div className="text-xs font-medium uppercase tracking-wide text-ink-subtle">Upcoming Leaves</div>
            <div className="mt-1.5 text-2xl font-bold text-warning">{leaves.length}</div>
            <div className="mt-1 text-xs text-ink-muted">Active or scheduled</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent>
            <div className="text-xs font-medium uppercase tracking-wide text-ink-subtle">Leave Conflicts</div>
            <div className={`mt-1.5 text-2xl font-bold ${leaveConflictsCount > 0 ? 'text-danger' : 'text-emerald-600'}`}>
              {leaveConflictsCount}
            </div>
            <div className="mt-1 text-xs text-ink-muted">Leaves overlapping scheduled classes</div>
          </CardContent>
        </Card>
      </div>

      {/* Filter Bar */}
      <form method="GET" className="flex flex-wrap items-center gap-3">
        <input type="hidden" name="tab" value={activeRole} />
        <input
          name="q"
          defaultValue={query}
          placeholder="Search teacher name…"
          className={`w-60 ${inputClass}`}
        />
        <select name="day" defaultValue={day} className={inputClass}>
          <option value="">Available any day</option>
          {WEEKDAYS_ORDERED.map((d) => (
            <option key={d.idx} value={d.idx}>
              Free on {d.short}
            </option>
          ))}
        </select>
        <Button type="submit" size="sm">Filter</Button>
        {(query || day) && (
          <Link href="/admin/availability" className="text-xs font-medium text-ink-muted hover:underline">
            Clear
          </Link>
        )}
      </form>

      {/* Scalable Weekly Availability Matrix */}
      <Card>
        <CardHeader>
          <CardTitle>
            Weekly availability matrix ({filteredTeachers.length} {activeRole === 'students' ? 'students' : 'teachers'})
          </CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{activeRole === 'students' ? 'Student' : 'Teacher'}</TableHead>
                {WEEKDAYS_ORDERED.map((d) => (
                  <TableHead key={d.idx}>{d.short}</TableHead>
                ))}
                <TableHead className="text-right">Total</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredTeachers.map((teacher) => {
                const tSlots = slotsByTeacher.get(teacher.id) ?? [];
                const tMin = tSlots.reduce(
                  (sum, s) => sum + Math.max(0, toMinutes(s.end) - toMinutes(s.start)),
                  0,
                );
                const tHours = (tMin / 60).toFixed(1).replace(/\.0$/, '');

                return (
                  <TableRow key={teacher.id}>
                    <TableCell>
                      <Link
                        href={
                          activeRole === 'students'
                            ? `/admin/students/${teacher.id}`
                            : `/admin/teachers/${teacher.id}`
                        }
                        className="font-medium text-primary-600 hover:underline"
                      >
                        {teacher.name}
                      </Link>
                    </TableCell>
                    {WEEKDAYS_ORDERED.map((d) => {
                      const daySlots = tSlots.filter((s) => s.weekday === d.idx);
                      return (
                        <TableCell key={d.idx} className="align-top">
                          {daySlots.length === 0 ? (
                            <span className="text-xs text-ink-subtle">—</span>
                          ) : (
                            <div className="flex flex-col gap-1">
                              {daySlots.map((s) => (
                                <span
                                  key={s.id}
                                  className="inline-block rounded bg-primary-600/10 px-1.5 py-0.5 text-[11px] font-medium text-primary-700"
                                >
                                  {formatCompact12(s.start)}–{formatCompact12(s.end)}
                                </span>
                              ))}
                            </div>
                          )}
                        </TableCell>
                      );
                    })}
                    <TableCell className="text-right">
                      <Badge variant={tSlots.length > 0 ? 'info' : 'neutral'}>{tHours}h</Badge>
                    </TableCell>
                  </TableRow>
                );
              })}
              {filteredTeachers.length === 0 && (
                <TableRow>
                  <TableCell colSpan={9} className="text-ink-muted">
                    No teachers match the selected filters.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* Upcoming Leaves */}
      <Card>
        <CardHeader>
          <CardTitle>Upcoming teacher leaves ({leaves.length})</CardTitle>
        </CardHeader>
        <CardContent>
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Teacher</TableHead>
                <TableHead>Dates</TableHead>
                <TableHead>Reason</TableHead>
                <TableHead>Class conflicts</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {leaves.map((l) => {
                const conflicts = upcomingClasses.filter((c) => {
                  if (c.teacherId !== l.teacherId) return false;
                  const d = formatIstDay(c.scheduledAt);
                  return l.startDate <= d && d <= l.endDate;
                }).length;

                return (
                  <TableRow key={l.id}>
                    <TableCell>
                      <Link
                        href={`/admin/teachers/${l.teacher.id}`}
                        className="font-medium text-primary-600 hover:underline"
                      >
                        {l.teacher.name}
                      </Link>
                    </TableCell>
                    <TableCell>
                      {l.startDate === l.endDate ? l.startDate : `${l.startDate} → ${l.endDate}`}
                    </TableCell>
                    <TableCell className="text-xs text-ink-muted">{l.note ?? '—'}</TableCell>
                    <TableCell>
                      {conflicts > 0 ? (
                        <Badge variant="danger">{conflicts} scheduled</Badge>
                      ) : (
                        <Badge variant="success">None</Badge>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
              {leaves.length === 0 && (
                <TableRow>
                  <TableCell colSpan={4} className="text-ink-muted">
                    No upcoming teacher leaves.
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
