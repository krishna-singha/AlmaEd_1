import { Role } from '@prisma/client';
import { prisma } from '@/modules/platform/prisma';

export interface TimeInterval {
  start: string;
  end: string;
}

const HM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

/**
 * Merges overlapping, contained, and contiguous ("HH:MM") time intervals.
 * Intervals with invalid format or start >= end are ignored.
 */
export function mergeTimeIntervals(intervals: readonly TimeInterval[]): TimeInterval[] {
  const valid = intervals
    .filter((iv) => HM_RE.test(iv.start) && HM_RE.test(iv.end) && iv.start < iv.end)
    .map((iv) => ({ start: iv.start, end: iv.end }))
    .sort((a, b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end));

  const merged: TimeInterval[] = [];
  for (const current of valid) {
    const last = merged[merged.length - 1];
    if (last && current.start <= last.end) {
      if (current.end > last.end) {
        last.end = current.end;
      }
    } else {
      merged.push(current);
    }
  }
  return merged;
}

/**
 * Adds a time slot to one or more weekdays for a teacher or student and merges any
 * overlapping, contained, or contiguous slots on each affected weekday.
 */
export async function upsertMergedAvailability(
  userId: string,
  weekdays: readonly number[],
  slot: TimeInterval,
  role: Role = Role.TEACHER,
): Promise<void> {
  if (!HM_RE.test(slot.start) || !HM_RE.test(slot.end) || slot.start >= slot.end) return;

  const uniqueDays = [...new Set(weekdays.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))];
  if (uniqueDays.length === 0) return;

  await prisma.$transaction(async (tx) => {
    for (const weekday of uniqueDays) {
      const existing = await tx.availability.findMany({
        where: { userId, role, weekday },
        select: { start: true, end: true },
      });

      const merged = mergeTimeIntervals([...existing, slot]);

      await tx.availability.deleteMany({ where: { userId, role, weekday } });
      if (merged.length > 0) {
        await tx.availability.createMany({
          data: merged.map((m) => ({ userId, role, weekday, start: m.start, end: m.end })),
        });
      }
    }
  });
}

export async function upsertMergedStudentAvailability(
  studentId: string,
  weekdays: readonly number[],
  slot: TimeInterval,
): Promise<void> {
  return upsertMergedAvailability(studentId, weekdays, slot, Role.STUDENT);
}
