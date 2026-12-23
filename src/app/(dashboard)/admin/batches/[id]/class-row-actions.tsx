'use client';

import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  getDayAvailabilityInfo,
  type AvailabilityWindow,
  type BookedSlot,
  type HolidayItem,
  type LeaveRange,
  type StudentScheduleInfo,
} from './availability-slots';

export function ClassRowActions({
  classId,
  defaultDate,
  defaultTime,
  todayYmd,
  durationMinutes,
  availability,
  leaves,
  holidays,
  bookedSlots,
  studentSchedules = [],
  onReschedule,
  onCancel,
}: {
  classId: string;
  defaultDate: string;
  defaultTime: string;
  todayYmd: string;
  durationMinutes: number;
  availability: AvailabilityWindow[];
  leaves: LeaveRange[];
  holidays: HolidayItem[];
  bookedSlots: BookedSlot[];
  studentSchedules?: StudentScheduleInfo[];
  onReschedule: (formData: FormData) => Promise<void>;
  onCancel: (formData: FormData) => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [selectedDate, setSelectedDate] = useState(defaultDate < todayYmd ? todayYmd : defaultDate);
  const [selectedTime, setSelectedTime] = useState(defaultTime);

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
        excludeClassId: classId,
      }),
    [selectedDate, durationMinutes, availability, leaves, holidays, bookedSlots, studentSchedules, classId],
  );

  const firstOpenSlot = dayInfo.slots.find((s) => !s.booked)?.hm ?? '';
  const effectiveTime = dayInfo.slots.some((s) => s.hm === selectedTime && !s.booked)
    ? selectedTime
    : firstOpenSlot;
  const canSubmit = !dayInfo.blockedReason && effectiveTime.length > 0;

  if (editing) {
    return (
      <form
        action={async (fd) => {
          await onReschedule(fd);
          setEditing(false);
        }}
        className="space-y-1.5"
      >
        <div className="flex flex-wrap items-center gap-1.5">
          <input type="hidden" name="classId" value={classId} />
          <input
            name="date"
            type="date"
            min={todayYmd}
            value={selectedDate}
            onChange={(e) => setSelectedDate(e.target.value)}
            required
            className="h-8 rounded border border-line-strong bg-surface px-2 text-xs text-ink"
          />
          <select
            name="time"
            value={effectiveTime}
            onChange={(e) => setSelectedTime(e.target.value)}
            disabled={dayInfo.slots.length === 0}
            required
            className="h-8 rounded border border-line-strong bg-surface px-2 text-xs text-ink disabled:opacity-50"
          >
            {dayInfo.slots.length === 0 ? (
              <option value="">No slots</option>
            ) : (
              dayInfo.slots.map((s) => (
                <option key={s.hm} value={s.hm} disabled={s.booked}>
                  {s.label}
                </option>
              ))
            )}
          </select>
          <Button type="submit" size="sm" disabled={!canSubmit}>
            Save
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => setEditing(false)}>
            Cancel
          </Button>
        </div>
        {dayInfo.blockedReason && (
          <p className="text-[11px] font-medium text-amber-700">{dayInfo.blockedReason}</p>
        )}
      </form>
    );
  }

  return (
    <div className="flex items-center gap-2">
      <Button type="button" size="sm" variant="secondary" onClick={() => setEditing(true)}>
        Reschedule
      </Button>
      <form action={onCancel}>
        <input type="hidden" name="classId" value={classId} />
        <Button type="submit" size="sm" variant="ghost" className="text-danger hover:bg-danger-soft">
          Cancel
        </Button>
      </form>
    </div>
  );
}
