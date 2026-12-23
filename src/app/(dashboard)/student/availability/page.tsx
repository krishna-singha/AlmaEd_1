import { revalidatePath } from 'next/cache';
import { Role } from '@prisma/client';
import { requireRole } from '@/modules/identity/guards';
import { prisma } from '@/modules/platform/prisma';
import { recordAudit } from '@/modules/platform/audit';
import { formatIstDay, fromIstDateTime } from '@/shared/ist';
import { upsertMergedStudentAvailability } from '@/modules/scheduling/intervals';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { AvailabilitySlotForm, LeaveForm } from '@/app/(dashboard)/teacher/availability/availability-form';

export const dynamic = 'force-dynamic';

const WEEKDAYS_ORDERED = [
  { idx: 1, short: 'Mon', full: 'Monday' },
  { idx: 2, short: 'Tue', full: 'Tuesday' },
  { idx: 3, short: 'Wed', full: 'Wednesday' },
  { idx: 4, short: 'Thu', full: 'Thursday' },
  { idx: 5, short: 'Fri', full: 'Friday' },
  { idx: 6, short: 'Sat', full: 'Saturday' },
  { idx: 0, short: 'Sun', full: 'Sunday' },
];

function toMinutes(hm: string): number {
  const [h, m] = hm.split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

function formatTime12(hm: string): string {
  const [hRaw, mRaw] = hm.split(':').map(Number);
  const h = hRaw ?? 0;
  const m = mRaw ?? 0;
  const period = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${period}`;
}

function todayIstYmd(): string {
  return formatIstDay(new Date());
}

export default async function StudentAvailabilityPage() {
  const actor = await requireRole('STUDENT');
  const todayYmd = todayIstYmd();

  const [slots, leaves, upcomingClasses] = await Promise.all([
    prisma.availability.findMany({
      where: { userId: actor.id, role: Role.STUDENT },
      orderBy: [{ weekday: 'asc' }, { start: 'asc' }],
    }),
    prisma.leave.findMany({
      where: { userId: actor.id, role: Role.STUDENT },
      orderBy: { startDate: 'asc' },
      take: 30,
    }),
    prisma.class.findMany({
      where: {
        status: 'SCHEDULED',
        scheduledAt: { gte: fromIstDateTime(todayYmd, '00:00') },
        batch: { students: { some: { studentId: actor.id } } },
      },
      select: { id: true, scheduledAt: true },
    }),
  ]);

  const totalMinutes = slots.reduce((sum, s) => sum + Math.max(0, toMinutes(s.end) - toMinutes(s.start)), 0);
  const totalHoursLabel = (totalMinutes / 60).toFixed(1).replace(/\.0$/, '');
  const activeDaysCount = new Set(slots.map((s) => s.weekday)).size;
  const upcomingLeaves = leaves.filter((l) => l.endDate >= todayYmd);

  async function addSlots(formData: FormData) {
    'use server';
    const student = await requireRole('STUDENT');
    const days = formData.getAll('days').map(Number).filter((d) => d >= 0 && d <= 6);
    const start = String(formData.get('start') ?? '').trim();
    const end = String(formData.get('end') ?? '').trim();
    if (days.length === 0 || !start || !end || start >= end) return;

    await upsertMergedStudentAvailability(student.id, days, { start, end });
    revalidatePath('/student/availability');
    revalidatePath('/admin/availability');
  }

  async function removeSlot(formData: FormData) {
    'use server';
    const student = await requireRole('STUDENT');
    const id = String(formData.get('id') ?? '');
    if (!id) return;
    await prisma.availability.deleteMany({
      where: { id, userId: student.id, role: Role.STUDENT },
    });
    revalidatePath('/student/availability');
    revalidatePath('/admin/availability');
  }

  async function addLeave(formData: FormData) {
    'use server';
    const student = await requireRole('STUDENT');
    const startDate = String(formData.get('from') ?? '').trim();
    const endDate = String(formData.get('to') ?? '').trim();
    const note = String(formData.get('note') ?? '').trim() || null;
    if (!startDate || !endDate || startDate < todayIstYmd() || endDate < startDate) return;

    await prisma.$transaction(async (tx) => {
      await tx.leave.create({
        data: { userId: student.id, role: Role.STUDENT, startDate, endDate, note },
      });
      await recordAudit(tx, student.id, 'student.leave_added', `Student added leave ${startDate} to ${endDate}`);
    });
    revalidatePath('/student/availability');
    revalidatePath('/admin/availability');
  }

  async function removeLeave(formData: FormData) {
    'use server';
    const student = await requireRole('STUDENT');
    const id = String(formData.get('id') ?? '');
    if (!id) return;
    await prisma.leave.deleteMany({
      where: { id, userId: student.id, role: Role.STUDENT },
    });
    revalidatePath('/student/availability');
    revalidatePath('/admin/availability');
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="My Availability & Leave"
        description="Set your weekly free study windows (IST) and upcoming leave dates. Admin can only schedule classes during your available slots."
      />

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Card>
          <CardContent className="py-3">
            <p className="text-xs text-ink-subtle">Weekly Free Hours</p>
            <p className="mt-1 text-xl font-semibold text-ink">{totalHoursLabel} hrs</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="py-3">
            <p className="text-xs text-ink-subtle">Active Days</p>
            <p className="mt-1 text-xl font-semibold text-ink">{activeDaysCount} / 7</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="py-3">
            <p className="text-xs text-ink-subtle">Upcoming Leaves</p>
            <p className="mt-1 text-xl font-semibold text-ink">{upcomingLeaves.length}</p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="py-3">
            <p className="text-xs text-ink-subtle">Upcoming Classes</p>
            <p className="mt-1 text-xl font-semibold text-ink">{upcomingClasses.length}</p>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle>Add Weekly Availability Windows</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <AvailabilitySlotForm onAddSlots={addSlots} />

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {WEEKDAYS_ORDERED.map((d) => {
              const daySlots = slots.filter((s) => s.weekday === d.idx);
              return (
                <div key={d.idx} className="rounded-xl border border-line bg-surface p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-ink">{d.full}</span>
                    <Badge variant={daySlots.length > 0 ? 'success' : 'neutral'}>
                      {daySlots.length}
                    </Badge>
                  </div>
                  {daySlots.length === 0 ? (
                    <p className="text-xs text-ink-subtle">Unavailable</p>
                  ) : (
                    <div className="space-y-1.5">
                      {daySlots.map((s) => (
                        <div
                          key={s.id}
                          className="flex items-center justify-between rounded-md border border-line bg-surface-muted px-2 py-1 text-xs"
                        >
                          <span className="font-medium text-ink">
                            {formatTime12(s.start)} – {formatTime12(s.end)}
                          </span>
                          <form action={removeSlot}>
                            <input type="hidden" name="id" value={s.id} />
                            <button
                              type="submit"
                              aria-label="Remove slot"
                              className="text-ink-subtle hover:text-red-600"
                            >
                              ✕
                            </button>
                          </form>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Mark Leave / Unavailable Dates</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <LeaveForm todayYmd={todayYmd} onAddLeave={addLeave} />

          {upcomingLeaves.length === 0 ? (
            <p className="text-xs text-ink-subtle">No upcoming leave dates.</p>
          ) : (
            <div className="space-y-2">
              {upcomingLeaves.map((l) => (
                <div
                  key={l.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-surface-muted px-3 py-2 text-xs"
                >
                  <div>
                    <span className="font-semibold text-ink">
                      {l.startDate} → {l.endDate}
                    </span>
                    {l.note && <span className="ml-2 text-ink-muted">({l.note})</span>}
                  </div>
                  <form action={removeLeave}>
                    <input type="hidden" name="id" value={l.id} />
                    <Button type="submit" size="sm" variant="ghost">
                      Cancel Leave
                    </Button>
                  </form>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
