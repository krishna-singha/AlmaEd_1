'use client';

import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  addDaysYmd,
  getDayAvailabilityInfo,
  toMin,
  weekdayFromYmd,
  type AvailabilityWindow,
  type BookedSlot,
  type HolidayItem,
  type LeaveRange,
  type StudentScheduleInfo,
} from './availability-slots';

export function ScheduleClassForm({
  todayYmd,
  durationMinutes,
  availability,
  leaves,
  holidays,
  bookedSlots,
  studentSchedules = [],
  action,
}: {
  todayYmd: string;
  durationMinutes: number;
  availability: AvailabilityWindow[];
  leaves: LeaveRange[];
  holidays: HolidayItem[];
  bookedSlots: BookedSlot[];
  studentSchedules?: StudentScheduleInfo[];
  action: (formData: FormData) => Promise<void>;
}) {
  const initialDate = useMemo(() => {
    if (availability.length === 0) return todayYmd;
    for (let i = 0; i < 30; i += 1) {
      const candidate = addDaysYmd(todayYmd, i);
      const isHoliday = holidays.some((h) => h.date === candidate);
      const isLeave = leaves.some((l) => candidate >= l.startDate && candidate <= l.endDate);
      const wd = weekdayFromYmd(candidate);
      const hasWindow = availability.some(
        (w) => w.weekday === wd && toMin(w.end) - toMin(w.start) >= durationMinutes,
      );
      if (!isHoliday && !isLeave && hasWindow) return candidate;
    }
    return todayYmd;
  }, [todayYmd, holidays, leaves, availability, durationMinutes]);

  const [selectedDate, setSelectedDate] = useState(initialDate);

  const dayInfo = useMemo(
    () =>
      getDayAvailabilityInfo({
        date: selectedDate,
        durationMinutes,
        availability,
        leaves,
        holidays,
        bookedSlots,
        studentSchedules,
      }),
    [selectedDate, durationMinutes, availability, leaves, holidays, bookedSlots, studentSchedules],
  );

  const firstOpenSlot = dayInfo.slots.find((s) => !s.booked)?.hm ?? '';
  const [selectedTime, setSelectedTime] = useState(firstOpenSlot);
  const effectiveTime = dayInfo.slots.some((s) => s.hm === selectedTime && !s.booked)
    ? selectedTime
    : firstOpenSlot;

  const canSubmit = !dayInfo.blockedReason && effectiveTime.length > 0;

  return (
    <form action={action} className="space-y-3">
      <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
        <div className="min-w-0">
          <label className="mb-1 block text-xs font-medium text-muted-foreground">Type</label>
          <select
            name="kind"
            defaultValue="CLASS"
            className="w-full min-w-0 max-w-full rounded-lg border border-border bg-card px-3 py-2 text-sm"
          >
            <option value="CLASS">Class</option>
            <option value="TEST">Test / Quiz</option>
          </select>
        </div>

        <div className="min-w-0">
          <label className="mb-1 block text-xs font-medium text-muted-foreground">Date (IST)</label>
          <input
            name="date"
            type="date"
            min={todayYmd}
            value={selectedDate}
            onChange={(e) => setSelectedDate(e.target.value)}
            required
            className="w-full min-w-0 max-w-full rounded-lg border border-border bg-card px-3 py-2 text-sm"
          />
        </div>

        <div className="min-w-0">
          <label className="mb-1 block text-xs font-medium text-muted-foreground">
            Available Time ({durationMinutes}m, IST)
          </label>
          <select
            name="time"
            value={effectiveTime}
            onChange={(e) => setSelectedTime(e.target.value)}
            disabled={dayInfo.slots.length === 0}
            required
            className="w-full min-w-0 max-w-full truncate rounded-lg border border-border bg-card px-3 py-2 text-sm disabled:opacity-50"
          >
            {dayInfo.slots.length === 0 ? (
              <option value="">No slots available</option>
            ) : (
              dayInfo.slots.map((s) => (
                <option key={s.hm} value={s.hm} disabled={s.booked}>
                  {s.label}
                </option>
              ))
            )}
          </select>
        </div>

        <div className="min-w-0">
          <label className="mb-1 block text-xs font-medium text-muted-foreground">What to Teach (optional)</label>
          <input
            name="topic"
            type="text"
            placeholder="e.g. Linear Algebra Ch. 4"
            className="w-full min-w-0 max-w-full rounded-lg border border-border bg-card px-3 py-2 text-sm"
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        {dayInfo.blockedReason ? (
          <p className="text-xs font-medium text-amber-700">{dayInfo.blockedReason}</p>
        ) : (
          <p className="text-xs text-muted-foreground">
            Showing {dayInfo.slots.filter((s) => !s.booked).length} open slot(s) from teacher&apos;s availability.
          </p>
        )}
        <Button type="submit" disabled={!canSubmit}>
          Schedule Class
        </Button>
      </div>
    </form>
  );
}
