import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { Role } from '@prisma/client';
import { auth } from '@/modules/identity/auth';
import { requireRole } from '@/modules/identity/guards';
import { prisma } from '@/modules/platform/prisma';
import { recordAudit } from '@/modules/platform/audit';
import { formatIstDay, fromIstDateTime } from '@/shared/ist';
import { upsertMergedAvailability } from '@/modules/scheduling/intervals';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { AvailabilitySlotForm, LeaveForm } from './availability-form';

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

export default async function TeacherAvailabilityPage() {
  const session = await auth();
  if (!session?.user) redirect('/login');

  const todayYmd = todayIstYmd();

  const [slots, leaves, upcomingClasses] = await Promise.all([
    prisma.availability.findMany({
      where: { userId: session.user.id, role: Role.TEACHER },
      orderBy: [{ weekday: 'asc' }, { start: 'asc' }],
    }),
    prisma.leave.findMany({
      where: { userId: session.user.id, role: Role.TEACHER },
      orderBy: { startDate: 'asc' },
      take: 30,
    }),
    prisma.class.findMany({
      where: {
        teacherId: session.user.id,
        status: 'SCHEDULED',
        scheduledAt: { gte: fromIstDateTime(todayYmd, '00:00') },
      },
      select: { id: true, scheduledAt: true },
    }),
  ]);

  const totalMinutes = slots.reduce((sum, s) => sum + Math.max(0, toMinutes(s.end) - toMinutes(s.start)), 0);
  const totalHoursLabel = (totalMinutes / 60).toFixed(1).replace(/\.0$/, '');
  const activeDaysCount = new Set(slots.map((s) => s.weekday)).size;
  const upcomingLeaves = leaves.filter((l) => l.endDate >= todayYmd);
  const pastLeaves = leaves.filter((l) => l.endDate < todayYmd).reverse();

  async function addSlots(formData: FormData) {
    'use server';
    const actor = await requireRole('TEACHER');
    const days = formData.getAll('days').map(Number).filter((d) => d >= 0 && d <= 6);
    const start = String(formData.get('start') ?? '').trim();
    const end = String(formData.get('end') ?? '').trim();
    if (days.length === 0 || !start || !end || start >= end) return;

    await upsertMergedAvailability(actor.id, days, { start, end });
    revalidatePath('/teacher/availability');
  }

  async function removeSlot(formData: FormData) {
    'use server';
    const actor = await requireRole('TEACHER');
    const id = String(formData.get('id') ?? '');
    if (!id) return;
    await prisma.availability.deleteMany({
      where: { id, userId: actor.id, role: Role.TEACHER },
    });
    revalidatePath('/teacher/availability');
  }

  async function addLeave(formData: FormData) {
    'use server';
    const actor = await requireRole('TEACHER');
    const startDate = String(formData.get('from') ?? '').trim();
    const endDate = String(formData.get('to') ?? '').trim();
    const note = String(formData.get('note') ?? '').trim() || null;
    if (!startDate || !endDate || startDate < todayIstYmd() || endDate < startDate) return;

    await prisma.$transaction(async (tx) => {
      await tx.leave.create({
        data: { userId: actor.id, role: Role.TEACHER, startDate, endDate, note },
      });
      await recordAudit(tx, actor.id, 'teacher.leave_added', `Teacher added leave ${startDate} to ${endDate}`);
    });
    revalidatePath('/teacher/availability');
  }

  async function removeLeave(formData: FormData) {
    'use server';
    const actor = await requireRole('TEACHER');
    const id = String(formData.get('id') ?? '');
    if (!id) return;
    await prisma.leave.deleteMany({
      where: { id, userId: actor.id, role: Role.TEACHER },
    });
    revalidatePath('/teacher/availability');
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Availability & Leave"
        description="Set your weekly free teaching hours across multiple days and manage upcoming leave dates (IST)."
      />

      {/* Summary Strip */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Card>
          <CardContent>
            <div className="text-xs font-medium uppercase tracking-wide text-ink-subtle">Weekly Free Hours</div>
            <div className="mt-1.5 text-2xl font-bold text-ink">{totalHoursLabel} hrs</div>
            <div className="mt-1 text-xs text-ink-muted">{slots.length} time windows set</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent>
            <div className="text-xs font-medium uppercase tracking-wide text-ink-subtle">Available Days</div>
            <div className="mt-1.5 text-2xl font-bold text-primary-600">{activeDaysCount} / 7</div>
            <div className="mt-1 text-xs text-ink-muted">Days open per week</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent>
            <div className="text-xs font-medium uppercase tracking-wide text-ink-subtle">Upcoming Leaves</div>
            <div className="mt-1.5 text-2xl font-bold text-warning">{upcomingLeaves.length}</div>
            <div className="mt-1 text-xs text-ink-muted">Active or scheduled</div>
          </CardContent>
        </Card>
      </div>

      {/* Weekly Free Hours Builder + 7-Day Grid */}
      <Card>
        <CardHeader>
          <CardTitle>Weekly schedule</CardTitle>
        </CardHeader>
        <CardContent className="space-y-6">
          <AvailabilitySlotForm onAddSlots={addSlots} />

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
            {WEEKDAYS_ORDERED.map((day) => {
              const daySlots = slots.filter((s) => s.weekday === day.idx);
              return (
                <div
                  key={day.idx}
                  className="flex flex-col rounded-xl border border-line bg-surface p-3"
                >
                  <div className="mb-2 flex items-center justify-between border-b border-line pb-1.5">
                    <span className="text-xs font-semibold text-ink">{day.full}</span>
                    <span className="text-[11px] text-ink-subtle">{daySlots.length}</span>
                  </div>
                  {daySlots.length === 0 ? (
                    <p className="py-2 text-xs text-ink-subtle">Unavailable</p>
                  ) : (
                    <div className="space-y-1.5">
                      {daySlots.map((s) => (
                        <div
                          key={s.id}
                          className="flex items-center justify-between gap-1 rounded-md border border-primary-600/20 bg-primary-600/5 px-2 py-1 text-[11px] font-medium text-primary-700"
                        >
                          <span>
                            {formatTime12(s.start)} – {formatTime12(s.end)}
                          </span>
                          <form action={removeSlot}>
                            <input type="hidden" name="id" value={s.id} />
                            <button
                              type="submit"
                              aria-label="Remove slot"
                              className="rounded px-1 text-ink-subtle hover:text-danger"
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

      {/* Leave Manager */}
      <div className="grid gap-6 lg:grid-cols-3">
        <Card>
          <CardHeader>
            <CardTitle>Request / Mark Leave</CardTitle>
          </CardHeader>
          <CardContent>
            <LeaveForm todayYmd={todayYmd} onAddLeave={addLeave} />
          </CardContent>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader>
            <CardTitle>Scheduled Leaves ({upcomingLeaves.length})</CardTitle>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            {upcomingLeaves.length === 0 ? (
              <p className="py-4 text-xs text-ink-muted">No upcoming leave dates marked.</p>
            ) : (
              <div className="space-y-2">
                {upcomingLeaves.map((l) => {
                  const conflicts = upcomingClasses.filter((c) => {
                    const d = formatIstDay(c.scheduledAt);
                    return l.startDate <= d && d <= l.endDate;
                  }).length;

                  return (
                    <div
                      key={l.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line px-3 py-2.5"
                    >
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium text-ink">
                            {l.startDate === l.endDate ? l.startDate : `${l.startDate} → ${l.endDate}`}
                          </span>
                          {conflicts > 0 && (
                            <Badge variant="danger">
                              {conflicts} scheduled class{conflicts === 1 ? '' : 'es'} conflict
                            </Badge>
                          )}
                        </div>
                        {l.note && <div className="text-xs text-ink-muted">{l.note}</div>}
                      </div>
                      <form action={removeLeave}>
                        <input type="hidden" name="id" value={l.id} />
                        <Button type="submit" size="sm" variant="ghost">Remove</Button>
                      </form>
                    </div>
                  );
                })}
              </div>
            )}

            {pastLeaves.length > 0 && (
              <details className="border-t border-line pt-3 text-xs">
                <summary className="cursor-pointer font-medium text-ink-muted hover:text-ink">
                  Past leaves ({pastLeaves.length})
                </summary>
                <div className="mt-2 space-y-1.5 text-ink-subtle">
                  {pastLeaves.map((l) => (
                    <div key={l.id} className="flex justify-between">
                      <span>{l.startDate} → {l.endDate}</span>
                      <span>{l.note ?? '—'}</span>
                    </div>
                  ))}
                </div>
              </details>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
