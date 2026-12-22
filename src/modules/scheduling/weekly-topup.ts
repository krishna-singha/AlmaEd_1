import { prisma } from '@/modules/platform/prisma';
import { formatIstDay, fromIstDateTime } from '@/shared/ist';
import { scheduleClass } from './classes';

/**
 * Generates upcoming Class rows for the next `daysAhead` days from WeeklySlots.
 * Idempotent via `@@unique([slotId, scheduledAt])` and `class_no_teacher_overlap`.
 */
export async function topUpWeeklyClasses(daysAhead = 21, actorId = 'system'): Promise<number> {
  const slots = await prisma.weeklySlot.findMany({
    where: { batch: { archivedAt: null } },
    select: { id: true, batchId: true, weekday: true, time: true },
  });
  if (slots.length === 0) return 0;

  let created = 0;
  const now = new Date();

  for (let d = 0; d <= daysAhead; d++) {
    const candidate = new Date(now.getTime() + d * 86_400_000);
    const istDay = formatIstDay(candidate);
    const istWeekday = new Date(`${istDay}T12:00:00+05:30`).getUTCDay();

    for (const slot of slots) {
      if (slot.weekday !== istWeekday) continue;
      const scheduledAt = fromIstDateTime(istDay, slot.time);
      if (scheduledAt <= now) continue;

      const exists = await prisma.class.findUnique({
        where: { slotId_scheduledAt: { slotId: slot.id, scheduledAt } },
        select: { id: true },
      });
      if (exists) continue;

      try {
        await scheduleClass({ batchId: slot.batchId, scheduledAt, actorId });
        created++;
      } catch {
        // Holiday, leave, or teacher overlap: skip cleanly without failing the sweep.
      }
    }
  }

  return created;
}
