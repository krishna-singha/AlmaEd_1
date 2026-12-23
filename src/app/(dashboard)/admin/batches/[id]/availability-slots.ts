export interface AvailabilityWindow {
  weekday: number;
  start: string;
  end: string;
}

export interface LeaveRange {
  startDate: string;
  endDate: string;
}

export interface HolidayItem {
  date: string;
  name: string;
}

export interface BookedSlot {
  classId?: string;
  date: string;
  startMin: number;
  endMin: number;
}

export interface StudentScheduleInfo {
  name: string;
  availability: AvailabilityWindow[];
  leaves: LeaveRange[];
  bookedSlots: BookedSlot[];
}

const WEEKDAY_NAMES = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;

export function toMin(hm: string): number {
  const [h, m] = hm.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

export function minToHm(min: number): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function formatTime12(hm: string): string {
  const [hRaw, mRaw] = hm.split(':').map(Number);
  const h = hRaw ?? 0;
  const m = mRaw ?? 0;
  const period = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${period}`;
}

export function weekdayFromYmd(ymd: string): number {
  return new Date(`${ymd}T12:00:00+05:30`).getUTCDay();
}

export function addDaysYmd(ymd: string, days: number): string {
  const d = new Date(`${ymd}T12:00:00+05:30`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function getDayAvailabilityInfo({
  date,
  durationMinutes,
  availability,
  leaves,
  holidays,
  bookedSlots,
  studentSchedules = [],
  excludeClassId,
}: {
  date: string;
  durationMinutes: number;
  availability: AvailabilityWindow[];
  leaves: LeaveRange[];
  holidays: HolidayItem[];
  bookedSlots: BookedSlot[];
  studentSchedules?: StudentScheduleInfo[];
  excludeClassId?: string;
}): {
  blockedReason: string | null;
  slots: Array<{ hm: string; label: string; booked: boolean }>;
} {
  if (availability.length === 0) {
    return {
      blockedReason:
        'This teacher has not set any availability slots yet. Ask them to add availability before scheduling.',
      slots: [],
    };
  }

  for (const st of studentSchedules) {
    if (st.availability.length === 0) {
      return {
        blockedReason: `Student ${st.name} has not set any availability slots yet. Ask them to add availability before scheduling.`,
        slots: [],
      };
    }
  }

  const holiday = holidays.find((h) => h.date === date);
  if (holiday) {
    return { blockedReason: `Holiday: ${holiday.name}`, slots: [] };
  }

  const onLeave = leaves.some((l) => date >= l.startDate && date <= l.endDate);
  if (onLeave) {
    return { blockedReason: 'Teacher is on leave on this date.', slots: [] };
  }

  for (const st of studentSchedules) {
    if (st.leaves.some((l) => date >= l.startDate && date <= l.endDate)) {
      return { blockedReason: `Student ${st.name} is on leave on this date.`, slots: [] };
    }
  }

  const wd = weekdayFromYmd(date);
  const dayWindows = availability.filter((w) => w.weekday === wd);
  if (dayWindows.length === 0) {
    return {
      blockedReason: `Teacher has no availability on ${WEEKDAY_NAMES[wd]}.`,
      slots: [],
    };
  }

  for (const st of studentSchedules) {
    if (!st.availability.some((w) => w.weekday === wd)) {
      return {
        blockedReason: `Student ${st.name} has no availability on ${WEEKDAY_NAMES[wd]}.`,
        slots: [],
      };
    }
  }

  const dayBooked = bookedSlots.filter(
    (b) => b.date === date && (!excludeClassId || b.classId !== excludeClassId),
  );
  const slots: Array<{ hm: string; label: string; booked: boolean }> = [];
  const seen = new Set<string>();

  for (const w of dayWindows) {
    const wStart = toMin(w.start);
    const wEnd = toMin(w.end);
    for (let m = wStart; m + durationMinutes <= wEnd; m += 30) {
      const hm = minToHm(m);
      if (seen.has(hm)) continue;
      const endM = m + durationMinutes;

      // Must fit inside EVERY student's availability for this weekday
      const fitsAllStudents = studentSchedules.every((st) =>
        st.availability.some((sw) => sw.weekday === wd && m >= toMin(sw.start) && endM <= toMin(sw.end)),
      );
      if (!fitsAllStudents) continue;

      seen.add(hm);
      const teacherBooked = dayBooked.some((b) => m < b.endMin && endM > b.startMin);
      const studentBooked = studentSchedules.some((st) =>
        st.bookedSlots.some(
          (b) =>
            b.date === date &&
            (!excludeClassId || b.classId !== excludeClassId) &&
            m < b.endMin &&
            endM > b.startMin,
        ),
      );
      const booked = teacherBooked || studentBooked;
      slots.push({
        hm,
        label: `${formatTime12(hm)} – ${formatTime12(minToHm(endM))}${booked ? ' (Booked)' : ''}`,
        booked,
      });
    }
  }

  slots.sort((a, b) => a.hm.localeCompare(b.hm));
  if (slots.length === 0) {
    return {
      blockedReason: `No ${durationMinutes}-min slot fits both teacher and student availability on ${WEEKDAY_NAMES[wd]}.`,
      slots,
    };
  }

  return { blockedReason: null, slots };
}
