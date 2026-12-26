'use client';

import { useMemo, useState } from 'react';
import type { ClassStatus } from '@prisma/client';
import { formatIstDay, formatIstTime } from '@/shared/ist';
import { isJoinWindowOpen } from '@/modules/meetings/join-window';
import { JoinMeetButton } from '@/components/join-meet-button';
import { ClassMaterialsManager, type ClassMaterialSummary } from '@/components/class-materials-manager';
import { ClassStatusBadge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ClassRowActions } from './class-row-actions';
import type {
  AvailabilityWindow,
  BookedSlot,
  HolidayItem,
  LeaveRange,
  StudentScheduleInfo,
} from './availability-slots';

export interface BatchClassRow {
  id: string;
  scheduledAtIso: string;
  defaultDate: string;
  defaultTime: string;
  topic: string | null;
  status: ClassStatus;
  joinUrl: string | null;
  materials: ClassMaterialSummary[];
}

type SortKey = 'date' | 'topic' | 'status';
type SortDir = 'asc' | 'desc';

export function BatchClassesTable({
  classes,
  todayYmd,
  durationMinutes,
  availability,
  leaves,
  holidays,
  bookedSlots,
  studentSchedules = [],
  onReschedule,
  onCancel,
  onUpdateTopic,
}: {
  classes: BatchClassRow[];
  todayYmd: string;
  durationMinutes: number;
  availability: AvailabilityWindow[];
  leaves: LeaveRange[];
  holidays: HolidayItem[];
  bookedSlots: BookedSlot[];
  studentSchedules?: StudentScheduleInfo[];
  onReschedule: (formData: FormData) => Promise<void>;
  onCancel: (formData: FormData) => Promise<void>;
  onUpdateTopic: (formData: FormData) => Promise<void>;
}) {
  const [sortKey, setSortKey] = useState<SortKey>('date');
  const [sortDir, setSortDir] = useState<SortDir>('desc');
  const [editingTopicId, setEditingTopicId] = useState<string | null>(null);
  const [nowDate] = useState(() => new Date());

  function toggleSort(col: SortKey) {
    if (sortKey === col) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(col);
      setSortDir('asc');
    }
  }

  function sortIcon(col: SortKey): string {
    if (sortKey !== col) return '↕';
    return sortDir === 'asc' ? '↑' : '↓';
  }

  const sorted = useMemo(() => {
    const mult = sortDir === 'asc' ? 1 : -1;
    return [...classes].sort((a, b) => {
      if (sortKey === 'topic') {
        return (a.topic ?? '').localeCompare(b.topic ?? '') * mult;
      }
      if (sortKey === 'status') {
        return a.status.localeCompare(b.status) * mult;
      }
      return (a.scheduledAtIso.localeCompare(b.scheduledAtIso)) * mult;
    });
  }, [classes, sortKey, sortDir]);

  if (classes.length === 0) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Classes (0)</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="py-6 text-center text-sm text-ink-subtle">No classes scheduled in this batch.</p>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Classes ({classes.length})</CardTitle>
      </CardHeader>
      <CardContent>
        <Table sortable={false}>
      <TableHeader>
        <TableRow>
          <TableHead>
            <button
              type="button"
              onClick={() => toggleSort('date')}
              className="inline-flex items-center gap-1 hover:text-ink"
            >
              Date &amp; Time <span className="text-[11px]">{sortIcon('date')}</span>
            </button>
          </TableHead>
          <TableHead>
            <button
              type="button"
              onClick={() => toggleSort('topic')}
              className="inline-flex items-center gap-1 hover:text-ink"
            >
              What to Teach <span className="text-[11px]">{sortIcon('topic')}</span>
            </button>
          </TableHead>
          <TableHead>
            <button
              type="button"
              onClick={() => toggleSort('status')}
              className="inline-flex items-center gap-1 hover:text-ink"
            >
              Status <span className="text-[11px]">{sortIcon('status')}</span>
            </button>
          </TableHead>
          <TableHead>Meet</TableHead>
          <TableHead>Actions</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {sorted.map((c) => {
          const dt = new Date(c.scheduledAtIso);
          const isPast = dt.getTime() <= nowDate.getTime();
          return (
            <TableRow key={c.id}>
              <TableCell className="font-medium text-ink">
                {formatIstDay(dt)} · {formatIstTime(dt)}
              </TableCell>
              <TableCell>
                {editingTopicId === c.id ? (
                  <form
                    action={async (fd) => {
                      await onUpdateTopic(fd);
                      setEditingTopicId(null);
                    }}
                    className="flex items-center gap-1.5"
                  >
                    <input type="hidden" name="classId" value={c.id} />
                    <input
                      name="topic"
                      defaultValue={c.topic ?? ''}
                      placeholder="What to teach..."
                      autoFocus
                      className="h-7 w-40 rounded border border-line-strong bg-surface px-2 text-xs text-ink focus:border-primary-600 focus:outline-none"
                    />
                    <button
                      type="submit"
                      className="rounded bg-primary-600 px-2 py-1 text-[11px] font-medium text-white hover:bg-primary-700"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingTopicId(null)}
                      className="rounded px-1.5 py-1 text-[11px] text-ink-muted hover:bg-surface-muted"
                    >
                      Cancel
                    </button>
                  </form>
                ) : (
                  <div className="flex items-center gap-2">
                    <span className="text-ink">{c.topic ?? '—'}</span>
                    <button
                      type="button"
                      onClick={() => setEditingTopicId(c.id)}
                      className="text-[11px] font-medium text-primary-600 hover:underline"
                    >
                      {c.topic ? 'Edit' : '+ Add'}
                    </button>
                  </div>
                )}
              </TableCell>
              <TableCell>
                <ClassStatusBadge status={c.status} scheduledAt={dt} />
              </TableCell>
              <TableCell>
                {c.status === 'SCHEDULED' ? (
                  <JoinMeetButton
                    classId={c.id}
                    scheduledAtIso={c.scheduledAtIso}
                    durationMinutes={durationMinutes}
                    hasJoinUrl={Boolean(c.joinUrl)}
                    initialOpen={Boolean(c.joinUrl) && isJoinWindowOpen(dt, durationMinutes, nowDate)}
                  />
                ) : (
                  <span className="text-xs text-ink-subtle">—</span>
                )}
              </TableCell>
              <TableCell>
                <div className="flex flex-wrap items-center gap-1.5">
                  <ClassMaterialsManager
                    classId={c.id}
                    classLabel={`${formatIstDay(dt)} · ${formatIstTime(dt)}`}
                    initialTopic={c.topic}
                    initialMaterials={c.materials}
                  />
                  {c.status === 'SCHEDULED' && !isPast && (
                    <ClassRowActions
                      classId={c.id}
                      defaultDate={c.defaultDate}
                      defaultTime={c.defaultTime}
                      todayYmd={todayYmd}
                      durationMinutes={durationMinutes}
                      availability={availability}
                      leaves={leaves}
                      holidays={holidays}
                      bookedSlots={bookedSlots}
                      studentSchedules={studentSchedules}
                      onReschedule={onReschedule}
                      onCancel={onCancel}
                    />
                  )}
                </div>
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
      </CardContent>
    </Card>
  );
}
