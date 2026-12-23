'use client';

import { useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';

export interface AvailabilityEntry {
  userId: string;
  role: 'TEACHER' | 'STUDENT';
  weekday: number;
  start: string;
  end: string;
}

const WEEKDAYS = [
  { idx: 1, short: 'Mon' },
  { idx: 2, short: 'Tue' },
  { idx: 3, short: 'Wed' },
  { idx: 4, short: 'Thu' },
  { idx: 5, short: 'Fri' },
  { idx: 6, short: 'Sat' },
  { idx: 0, short: 'Sun' },
] as const;

const inputClass =
  'h-9 w-full rounded-md border border-line-strong bg-surface px-3 text-sm text-ink placeholder:text-ink-subtle focus:border-primary-600 focus:outline-none';

function toMin(hm: string): number {
  const [h, m] = hm.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
}

function minTo12(min: number): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  const period = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${String(m).padStart(2, '0')} ${period}`;
}

function hmTo12(hm: string): string {
  return minTo12(toMin(hm));
}

export function CreateBatchForm({
  teachers,
  students,
  availabilities,
  action,
}: {
  teachers: Array<{ id: string; name: string }>;
  students: Array<{ id: string; name: string }>;
  availabilities: AvailabilityEntry[];
  action: (formData: FormData) => Promise<void>;
}) {
  const [teacherId, setTeacherId] = useState('');
  const [studentId, setStudentId] = useState('');
  const [durationMinutes, setDurationMinutes] = useState(60);

  const teacherSlots = useMemo(
    () => availabilities.filter((a) => a.role === 'TEACHER' && a.userId === teacherId),
    [availabilities, teacherId],
  );
  const studentSlots = useMemo(
    () => availabilities.filter((a) => a.role === 'STUDENT' && a.userId === studentId),
    [availabilities, studentId],
  );

  const mutualWindows = useMemo(() => {
    if (!teacherId || !studentId) return [];
    const out: Array<{ weekday: number; dayShort: string; startMin: number; endMin: number }> = [];
    for (const d of WEEKDAYS) {
      const tDay = teacherSlots.filter((s) => s.weekday === d.idx);
      const sDay = studentSlots.filter((s) => s.weekday === d.idx);
      for (const tw of tDay) {
        for (const sw of sDay) {
          const startMin = Math.max(toMin(tw.start), toMin(sw.start));
          const endMin = Math.min(toMin(tw.end), toMin(sw.end));
          if (endMin - startMin >= Math.max(15, durationMinutes)) {
            out.push({ weekday: d.idx, dayShort: d.short, startMin, endMin });
          }
        }
      }
    }
    return out;
  }, [teacherId, studentId, teacherSlots, studentSlots, durationMinutes]);

  const teacherName = teachers.find((t) => t.id === teacherId)?.name ?? 'Teacher';
  const studentName = students.find((s) => s.id === studentId)?.name ?? 'Student';

  return (
    <div className="space-y-4">
      <form action={action} className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <div>
          <label className="block text-[11px] font-medium text-ink-muted">Batch name</label>
          <input
            name="name"
            placeholder="e.g. Aarav — Math (1:1)"
            required
            className={`mt-1 ${inputClass}`}
          />
        </div>
        <div>
          <label className="block text-[11px] font-medium text-ink-muted">Teacher</label>
          <select
            name="teacherId"
            required
            value={teacherId}
            onChange={(e) => setTeacherId(e.target.value)}
            className={`mt-1 ${inputClass}`}
          >
            <option value="">Select teacher…</option>
            {teachers.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-[11px] font-medium text-ink-muted">Primary student</label>
          <select
            name="studentId"
            required
            value={studentId}
            onChange={(e) => setStudentId(e.target.value)}
            className={`mt-1 ${inputClass}`}
          >
            <option value="">Select student…</option>
            {students.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="block text-[11px] font-medium text-ink-muted">Duration (min)</label>
          <input
            name="durationMinutes"
            type="number"
            value={durationMinutes}
            onChange={(e) => setDurationMinutes(Math.max(15, Number(e.target.value) || 60))}
            min={15}
            max={240}
            className={`mt-1 ${inputClass}`}
          />
        </div>
        <div className="flex items-end">
          <Button type="submit" className="w-full">
            Create Batch
          </Button>
        </div>
      </form>

      {(teacherId || studentId) && (
        <div className="space-y-3 rounded-xl border border-line bg-surface-muted/40 p-4 text-xs">
          <div className="grid gap-3 md:grid-cols-2">
            {teacherId && (
              <div className="space-y-1.5 rounded-lg border border-line bg-surface p-3">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-ink">{teacherName} (Teacher)</span>
                  <Badge variant={teacherSlots.length > 0 ? 'info' : 'warning'}>
                    {teacherSlots.length} slot(s)
                  </Badge>
                </div>
                {teacherSlots.length === 0 ? (
                  <p className="text-amber-700">No availability submitted yet.</p>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {WEEKDAYS.flatMap((d) =>
                      teacherSlots
                        .filter((s) => s.weekday === d.idx)
                        .map((s, i) => (
                          <span
                            key={`${d.idx}-${i}`}
                            className="rounded bg-surface-muted px-2 py-0.5 text-[11px] text-ink"
                          >
                            <strong>{d.short}:</strong> {hmTo12(s.start)}–{hmTo12(s.end)}
                          </span>
                        )),
                    )}
                  </div>
                )}
              </div>
            )}

            {studentId && (
              <div className="space-y-1.5 rounded-lg border border-line bg-surface p-3">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-ink">{studentName} (Student)</span>
                  <Badge variant={studentSlots.length > 0 ? 'info' : 'warning'}>
                    {studentSlots.length} slot(s)
                  </Badge>
                </div>
                {studentSlots.length === 0 ? (
                  <p className="text-amber-700">No availability submitted yet.</p>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {WEEKDAYS.flatMap((d) =>
                      studentSlots
                        .filter((s) => s.weekday === d.idx)
                        .map((s, i) => (
                          <span
                            key={`${d.idx}-${i}`}
                            className="rounded bg-surface-muted px-2 py-0.5 text-[11px] text-ink"
                          >
                            <strong>{d.short}:</strong> {hmTo12(s.start)}–{hmTo12(s.end)}
                          </span>
                        )),
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {teacherId && studentId && (
            <div className="rounded-lg border border-line bg-surface p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-ink">
                  Mutual Available Windows ({durationMinutes} min+)
                </span>
                <Badge variant={mutualWindows.length > 0 ? 'success' : 'danger'}>
                  {mutualWindows.length > 0
                    ? `${mutualWindows.length} matching window(s)`
                    : 'No overlap'}
                </Badge>
              </div>
              {mutualWindows.length === 0 ? (
                <p className="mt-1 text-amber-700">
                  No overlapping {durationMinutes}-min time slots between {teacherName} and {studentName}. Update either availability before scheduling classes.
                </p>
              ) : (
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {mutualWindows.map((w, i) => (
                    <span
                      key={i}
                      className="rounded-md border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-800"
                    >
                      {w.dayShort}: {minTo12(w.startMin)} – {minTo12(w.endMin)}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
