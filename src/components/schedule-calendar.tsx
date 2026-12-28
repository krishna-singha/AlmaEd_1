'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import type { Role } from '@prisma/client';
import type {
  CalendarClassItem,
  CalendarHolidayItem,
  CalendarLeaveItem,
} from '@/modules/scheduling/calendar-data';
import {
  computeOverlapLanes,
  minuteToHm,
  snapQuarterMinute,
  type TimedSpan,
} from '@/modules/scheduling/calendar-layout';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  getDayAvailabilityInfo,
  type AvailabilityWindow,
  type BookedSlot,
  type LeaveRange,
  type StudentScheduleInfo,
} from '@/app/(dashboard)/admin/batches/[id]/availability-slots';
import { JOIN_OPEN_MINUTES_BEFORE } from '@/modules/meetings/join-window';

type CalendarView = 'day' | 'week' | 'month' | 'agenda';

interface BatchOption {
  id: string;
  name: string;
  durationMinutes?: number;
  availability?: AvailabilityWindow[];
  leaves?: LeaveRange[];
  bookedSlots?: BookedSlot[];
  studentSchedules?: StudentScheduleInfo[];
}

interface ScheduleCalendarProps {
  role: Role;
  timeZone: string;
  events: CalendarClassItem[];
  holidays: CalendarHolidayItem[];
  leaves: CalendarLeaveItem[];
  feedUrl?: string;
  batches?: BatchOption[];
  onReschedule?: (formData: FormData) => Promise<void>;
  onStatusChange?: (formData: FormData) => Promise<void>;
  onCreateClass?: (formData: FormData) => Promise<void>;
}

const HOUR_PX = 48;
const PX_PER_MIN = HOUR_PX / 60;
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const HOURS = Array.from({ length: 24 }, (_, i) => i);

function ymdInTz(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

function hmInTz(date: Date, timeZone: string): { hour: number; minute: number; totalMin: number; label: string } {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const hour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0') % 24;
  const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
  const period = hour >= 12 ? 'pm' : 'am';
  const hour12 = hour % 12 || 12;
  const label = `${hour12}:${String(minute).padStart(2, '0')} ${period}`;
  return { hour, minute, totalMin: hour * 60 + minute, label };
}

function addDays(date: Date, days: number): Date {
  const d = new Date(date);
  d.setDate(d.getDate() + days);
  return d;
}

function startOfWeek(date: Date): Date {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  d.setDate(d.getDate() - d.getDay());
  return d;
}

function startOfMonthGrid(date: Date): Date {
  return startOfWeek(new Date(date.getFullYear(), date.getMonth(), 1));
}

function isTestClass(kind?: string, topic?: string | null): boolean {
  return kind === 'TEST' || /\b(test|quiz|exam|assessment|mock)\b/i.test(topic ?? '');
}

function eventPillClass(status: string, kind?: string, topic?: string | null): string {
  if (status === 'COMPLETED') {
    return 'border-emerald-500/40 bg-emerald-500/15 text-emerald-800 dark:text-emerald-200';
  }
  if (status === 'CANCELLED' || status === 'REMOVED') {
    return 'border-danger-line bg-danger-soft/75 text-danger line-through opacity-85';
  }
  if (isTestClass(kind, topic)) {
    return 'border-info-line bg-info-soft text-info';
  }
  return 'border-primary-600/40 bg-primary-600/15 text-primary-800';
}

function batchHref(role: Role, batchId: string): string {
  if (role === 'ADMIN') return `/admin/batches/${batchId}`;
  if (role === 'TEACHER') return `/teacher/batches/${batchId}`;
  if (role === 'STUDENT') return `/student/batches/${batchId}`;
  return '/guardian';
}

interface DisplayCalendarEvent extends CalendarClassItem {
  displayKey?: string;
  movedFrom?: boolean;
  sourceEvent?: CalendarClassItem;
}

interface PositionedEvent extends TimedSpan {
  event: DisplayCalendarEvent;
  startLabel: string;
}

interface OverlapCluster<T extends TimedSpan> {
  startMin: number;
  endMin: number;
  items: T[];
}

function groupOverlappingSpans<T extends TimedSpan>(spans: T[]): OverlapCluster<T>[] {
  if (spans.length === 0) return [];
  const sorted = [...spans].sort((a, b) => a.startMin - b.startMin || b.endMin - a.endMin);
  const clusters: OverlapCluster<T>[] = [];
  for (const item of sorted) {
    const last = clusters[clusters.length - 1];
    if (!last || item.startMin >= last.endMin) {
      clusters.push({ startMin: item.startMin, endMin: item.endMin, items: [item] });
    } else {
      last.items.push(item);
      last.endMin = Math.max(last.endMin, item.endMin);
    }
  }
  return clusters;
}

const MAX_DAY_LANES = 3;

function CalendarEventCard({
  item,
  leftStyle,
  widthStyle,
  canDrag,
  onDragStartEvent,
  onDragEndEvent,
  onSelectEvent,
}: {
  item: PositionedEvent;
  leftStyle: string;
  widthStyle: string;
  canDrag: boolean;
  onDragStartEvent: (ev: CalendarClassItem, grabOffsetMin: number) => void;
  onDragEndEvent: () => void;
  onSelectEvent: (ev: CalendarClassItem) => void;
}) {
  const ev = item.event;
  const topPx = item.startMin * PX_PER_MIN;
  const heightPx = Math.max(22, (item.endMin - item.startMin) * PX_PER_MIN);

  return (
    <button
      type="button"
      draggable={canDrag}
      onDragStart={(e) => {
        if (!canDrag) return;
        const rect = e.currentTarget.getBoundingClientRect();
        onDragStartEvent(ev.sourceEvent ?? ev, Math.max(0, (e.clientY - rect.top) / PX_PER_MIN));
      }}
      onDragEnd={onDragEndEvent}
      onClick={(e) => {
        e.stopPropagation();
        onSelectEvent(ev.sourceEvent ?? ev);
      }}
      style={{
        top: `${topPx}px`,
        height: `${heightPx}px`,
        left: leftStyle,
        width: widthStyle,
      }}
      className={`absolute z-10 overflow-hidden rounded-md border px-1.5 py-0.5 text-left text-[11px] shadow-xs transition-opacity hover:opacity-90 ${eventPillClass(ev.status, ev.kind, ev.topic)} ${
        canDrag ? 'cursor-grab active:cursor-grabbing' : 'cursor-pointer'
      }`}
      title={`${ev.movedFrom ? 'Moved from · ' : ''}${item.startLabel} · ${ev.batchName} (${ev.teacherName})`}
    >
      <div className="truncate font-semibold leading-tight">
        {ev.movedFrom
          ? 'Moved · '
          : ev.status === 'CANCELLED'
            ? 'Cancelled · '
            : ev.rescheduled
              ? 'Rescheduled · '
              : ''}
        {ev.batchName}
      </div>
      {heightPx >= 34 && (
        <div className="truncate text-[10px] opacity-80">
          {item.startLabel} · {ev.teacherName}
          {ev.pendingRescheduleAtIso ? ' · Move pending' : ''}
        </div>
      )}
    </button>
  );
}

export function ScheduleCalendar({
  role,
  timeZone,
  events,
  holidays,
  leaves,
  batches = [],
  onReschedule,
  onStatusChange,
  onCreateClass,
}: ScheduleCalendarProps) {
  const [view, setView] = useState<CalendarView>('week');
  const [cursor, setCursor] = useState<Date>(() => new Date());
  const [selectedEvent, setSelectedEvent] = useState<CalendarClassItem | null>(null);
  const [clusterModal, setClusterModal] = useState<{
    dateLabel: string;
    timeLabel: string;
    items: DisplayCalendarEvent[];
  } | null>(null);
  const [rescheduleDate, setRescheduleDate] = useState<string>('');
  const [rescheduleTime, setRescheduleTime] = useState<string>('');
  const [createSlot, setCreateSlot] = useState<{ date: string; time: string } | null>(null);
  const [modalBatchId, setModalBatchId] = useState<string>(() => batches[0]?.id ?? '');
  const [modalDate, setModalDate] = useState<string>('');
  const [modalTime, setModalTime] = useState<string>('');
  const [modalDuration, setModalDuration] = useState<number>(batches[0]?.durationMinutes ?? 60);
  const [pendingMove, setPendingMove] = useState<{
    event: CalendarClassItem;
    toDate: string;
    toTime: string;
  } | null>(null);
  const [dragPreview, setDragPreview] = useState<{ ymd: string; minute: number } | null>(null);
  const [showMiniMonth, setShowMiniMonth] = useState(true);
  const [searchFilter, setSearchFilter] = useState('');
  const [nowDate, setNowDate] = useState<Date | null>(null);

  const draggingRef = useRef<{ event: CalendarClassItem; grabOffsetMin: number } | null>(null);
  const timeGridScrollRef = useRef<HTMLDivElement>(null);

  const canAdminEdit = role === 'ADMIN';

  // Live red "now" indicator
  useEffect(() => {
    const initial = setTimeout(() => setNowDate(new Date()), 0);
    const timer = setInterval(() => setNowDate(new Date()), 60_000);
    return () => {
      clearTimeout(initial);
      clearInterval(timer);
    };
  }, []);

  const todayYmd = useMemo(() => ymdInTz(nowDate ?? new Date(), timeZone), [nowDate, timeZone]);
  const nowHm = useMemo(() => (nowDate ? hmInTz(nowDate, timeZone) : null), [nowDate, timeZone]);

  function isPastEvent(ev: CalendarClassItem): boolean {
    return new Date(ev.scheduledAtIso).getTime() <= (nowDate ?? new Date()).getTime();
  }

  function openEventModal(ev: CalendarClassItem) {
    const evDate = ymdInTz(new Date(ev.scheduledAtIso), timeZone);
    const evTime = minuteToHm(hmInTz(new Date(ev.scheduledAtIso), timeZone).totalMin);
    setRescheduleDate(evDate < todayYmd ? todayYmd : evDate);
    setRescheduleTime(evTime);
    setSelectedEvent(ev);
  }

  function handleDragStartEvent(ev: CalendarClassItem, grabOffsetMin: number) {
    draggingRef.current = { event: ev, grabOffsetMin };
  }

  function handleDragEndEvent() {
    draggingRef.current = null;
    setDragPreview(null);
  }

  const rescheduleBatch = useMemo(
    () => (selectedEvent ? batches.find((b) => b.id === selectedEvent.batchId) ?? null : null),
    [selectedEvent, batches],
  );

  const rescheduleDayInfo = useMemo(() => {
    if (!selectedEvent || !rescheduleBatch || !rescheduleBatch.availability || !rescheduleDate) {
      return null;
    }
    return getDayAvailabilityInfo({
      date: rescheduleDate,
      durationMinutes: selectedEvent.durationMinutes || rescheduleBatch.durationMinutes || 60,
      availability: rescheduleBatch.availability,
      leaves: rescheduleBatch.leaves ?? [],
      holidays: holidays.map((h) => ({ date: h.date, name: h.name })),
      bookedSlots: rescheduleBatch.bookedSlots ?? [],
      studentSchedules: rescheduleBatch.studentSchedules ?? [],
      excludeClassId: selectedEvent.id,
    });
  }, [selectedEvent, rescheduleBatch, rescheduleDate, holidays]);

  const effectiveRescheduleTime = useMemo(() => {
    if (!rescheduleDayInfo) return rescheduleTime;
    const open = rescheduleDayInfo.slots.filter((s) => !s.booked);
    if (open.some((s) => s.hm === rescheduleTime)) return rescheduleTime;
    return open[0]?.hm ?? '';
  }, [rescheduleDayInfo, rescheduleTime]);

  const filteredEvents = useMemo(() => {
    const q = searchFilter.trim().toLowerCase();
    if (!q) return events;
    return events.filter(
      (ev) =>
        ev.batchName.toLowerCase().includes(q) ||
        ev.teacherName.toLowerCase().includes(q) ||
        (ev.topic ?? '').toLowerCase().includes(q) ||
        ev.studentNames.some((s) => s.toLowerCase().includes(q)),
    );
  }, [events, searchFilter]);

  const nextClass = useMemo(() => {
    const refMs = (nowDate ?? new Date()).getTime();
    return events
      .filter((ev) => ev.status === 'SCHEDULED' && new Date(ev.scheduledAtIso).getTime() + ev.durationMinutes * 60_000 > refMs)
      .sort((a, b) => a.scheduledAtIso.localeCompare(b.scheduledAtIso))[0] ?? null;
  }, [events, nowDate]);

  const scheduleStats = useMemo(() => {
    let today = 0;
    let scheduled = 0;
    let completed = 0;
    for (const ev of filteredEvents) {
      if (ev.status === 'COMPLETED') completed += 1;
      if (ev.status === 'SCHEDULED') {
        scheduled += 1;
        if (ymdInTz(new Date(ev.scheduledAtIso), timeZone) === todayYmd) today += 1;
      }
    }
    return { today, scheduled, completed };
  }, [filteredEvents, timeZone, todayYmd]);

  const eventsByDay = useMemo(() => {
    const map = new Map<string, DisplayCalendarEvent[]>();
    for (const ev of filteredEvents) {
      const key = ymdInTz(new Date(ev.scheduledAtIso), timeZone);
      const arr = map.get(key) ?? [];
      arr.push({ ...ev, displayKey: ev.id });
      map.set(key, arr);

      for (const oldIso of ev.rescheduleHistory ?? []) {
        const oldKey = ymdInTz(new Date(oldIso), timeZone);
        const oldArr = map.get(oldKey) ?? [];
        oldArr.push({
          ...ev,
          displayKey: `${ev.id}:old:${oldIso}`,
          scheduledAtIso: oldIso,
          status: 'CANCELLED',
          movedFrom: true,
          sourceEvent: ev,
        });
        map.set(oldKey, oldArr);
      }
    }
    return map;
  }, [filteredEvents, timeZone]);

  const holidaysByDay = useMemo(() => {
    const map = new Map<string, CalendarHolidayItem[]>();
    for (const h of holidays) {
      const arr = map.get(h.date) ?? [];
      arr.push(h);
      map.set(h.date, arr);
    }
    return map;
  }, [holidays]);

  const monthDays = useMemo(() => {
    const start = startOfMonthGrid(cursor);
    return Array.from({ length: 42 }, (_, i) => addDays(start, i));
  }, [cursor]);

  const visibleGridDays = useMemo(() => {
    if (view === 'day') {
      return [new Date(cursor.getFullYear(), cursor.getMonth(), cursor.getDate())];
    }
    const start = startOfWeek(cursor);
    return Array.from({ length: 7 }, (_, i) => addDays(start, i));
  }, [cursor, view]);

  // Auto-scroll Day/Week time grid to first event of visible days (or 8 AM)
  const firstVisibleMinute = useMemo(() => {
    const mins: number[] = [];
    for (const d of visibleGridDays) {
      const dayEvs = eventsByDay.get(ymdInTz(d, timeZone)) ?? [];
      for (const ev of dayEvs) {
        mins.push(hmInTz(new Date(ev.scheduledAtIso), timeZone).totalMin);
      }
    }
    return mins.length > 0 ? Math.min(...mins) : 8 * 60;
  }, [eventsByDay, timeZone, visibleGridDays]);

  useEffect(() => {
    if (view !== 'day' && view !== 'week') return;
    timeGridScrollRef.current?.scrollTo({
      top: Math.max(0, firstVisibleMinute - 45) * PX_PER_MIN,
    });
  }, [firstVisibleMinute, view, cursor]);

  const selectedModalBatch = useMemo(
    () => batches.find((b) => b.id === modalBatchId) ?? batches[0] ?? null,
    [batches, modalBatchId],
  );

  const modalDayInfo = useMemo(() => {
    if (!createSlot || !selectedModalBatch || !selectedModalBatch.availability) {
      return null;
    }
    return getDayAvailabilityInfo({
      date: modalDate || createSlot.date,
      durationMinutes: modalDuration || selectedModalBatch.durationMinutes || 60,
      availability: selectedModalBatch.availability,
      leaves: selectedModalBatch.leaves ?? [],
      holidays: holidays.map((h) => ({ date: h.date, name: h.name })),
      bookedSlots: selectedModalBatch.bookedSlots ?? [],
      studentSchedules: selectedModalBatch.studentSchedules ?? [],
    });
  }, [createSlot, selectedModalBatch, modalDate, modalDuration, holidays]);

  const effectiveModalTime = useMemo(() => {
    if (!modalDayInfo) return modalTime || createSlot?.time || '16:00';
    const open = modalDayInfo.slots.filter((s) => !s.booked);
    if (open.some((s) => s.hm === modalTime)) return modalTime;
    return open[0]?.hm ?? '';
  }, [modalDayInfo, modalTime, createSlot]);

  function openCreateModal(date: string, time: string) {
    const firstBatch = batches[0];
    setModalBatchId(firstBatch?.id ?? '');
    setModalDate(date);
    setModalTime(time);
    setModalDuration(firstBatch?.durationMinutes ?? 60);
    setCreateSlot({ date, time });
  }

  function stepCursor(dir: -1 | 1) {
    setCursor((prev) => {
      if (view === 'day') return addDays(prev, dir);
      if (view === 'month') return new Date(prev.getFullYear(), prev.getMonth() + dir, 1);
      return addDays(prev, dir * 7);
    });
  }

  const headerTitle = useMemo(() => {
    if (view === 'day') {
      return cursor.toLocaleDateString('en-IN', {
        weekday: 'short',
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      });
    }
    if (view === 'week') {
      const first = visibleGridDays[0];
      const last = visibleGridDays[6];
      if (first && last) {
        return `${first.toLocaleDateString('en-IN', { month: 'short', day: 'numeric' })} – ${last.toLocaleDateString('en-IN', { month: 'short', day: 'numeric', year: 'numeric' })}`;
      }
    }
    return cursor.toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
  }, [cursor, view, visibleGridDays]);

  const agendaDays = useMemo(() => {
    return Array.from(eventsByDay.entries()).sort(([a], [b]) => a.localeCompare(b));
  }, [eventsByDay]);

  return (
    <div className="space-y-4">
      {/* Next Class Spotlight */}
      {nextClass && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-primary-600/25 bg-primary-600/[0.06] px-4 py-2.5 text-xs">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <Badge variant="info">Next class</Badge>
            <span className="font-semibold text-ink">{nextClass.batchName}</span>
            <span className="text-ink-muted">
              {ymdInTz(new Date(nextClass.scheduledAtIso), timeZone) === todayYmd
                ? 'Today'
                : ymdInTz(new Date(nextClass.scheduledAtIso), timeZone)}{' '}
              · {hmInTz(new Date(nextClass.scheduledAtIso), timeZone).label}
              {nextClass.topic ? ` — ${nextClass.topic}` : ''}
              {role !== 'TEACHER' ? ` · ${nextClass.teacherName}` : ''}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {nextClass.joinUrl && (
              <a
                href={nextClass.joinUrl}
                target="_blank"
                rel="noreferrer"
                className="inline-flex h-7 items-center rounded-md bg-primary-600 px-2.5 text-[11px] font-semibold text-white hover:bg-primary-700"
              >
                Join Meet ↗
              </a>
            )}
            <button
              type="button"
              onClick={() => openEventModal(nextClass)}
              className="inline-flex h-7 items-center rounded-md border border-line bg-surface px-2.5 text-[11px] font-medium text-ink hover:bg-surface-muted"
            >
              Details
            </button>
          </div>
        </div>
      )}

      {/* Controls & Legend */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" variant="secondary" onClick={() => setCursor(new Date())}>
            Today
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => stepCursor(-1)} aria-label="Previous">
            ‹
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => stepCursor(1)} aria-label="Next">
            ›
          </Button>
          <h2 className="ml-1 text-base font-semibold text-ink sm:text-lg">{headerTitle}</h2>
          <button
            type="button"
            onClick={() => setShowMiniMonth((s) => !s)}
            className="hidden rounded-md border border-line px-2 py-1 text-[11px] font-medium text-ink-muted hover:bg-surface-muted lg:inline-flex"
          >
            {showMiniMonth ? 'Hide mini month' : 'Show mini month'}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {(role === 'ADMIN' || role === 'TEACHER') && (
            <input
              value={searchFilter}
              onChange={(e) => setSearchFilter(e.target.value)}
              placeholder="Filter batches…"
              className="h-8 w-40 rounded-md border border-line bg-surface px-2.5 text-xs text-ink placeholder:text-ink-subtle focus:border-primary-600 focus:outline-none sm:w-44"
            />
          )}
          <div className="hidden items-center gap-2 text-[11px] text-ink-muted xl:flex">
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-primary-600" /> Scheduled
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-info" /> Test
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-emerald-500" /> Completed
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-danger" /> Cancelled
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-amber-500" /> Holiday
            </span>
            <span className="inline-flex items-center gap-1">
              <span className="h-2 w-2 rounded-full bg-rose-500" /> Leave
            </span>
          </div>

          <div className="flex items-center gap-1 rounded-lg border border-line bg-surface p-1">
            {(['day', 'week', 'month', 'agenda'] as const).map((v) => (
              <button
                key={v}
                type="button"
                onClick={() => setView(v)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium capitalize transition-colors ${
                  view === v
                    ? 'bg-primary-600 text-white'
                    : 'text-ink-muted hover:bg-surface-muted hover:text-ink'
                }`}
              >
                {v}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Main Calendar Area + Optional Mini-Month Navigator */}
      <div className={showMiniMonth ? 'grid gap-4 lg:grid-cols-[210px_1fr] lg:items-start' : ''}>
        {showMiniMonth && (
          <div className="hidden rounded-xl border border-line bg-surface p-3 lg:block">
            <div className="mb-2 flex items-center justify-between text-xs font-semibold text-ink">
              <span>{cursor.toLocaleDateString('en-IN', { month: 'short', year: 'numeric' })}</span>
              <div className="flex gap-1">
                <button
                  type="button"
                  onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() - 1, 1))}
                  className="rounded px-1.5 py-0.5 text-ink-muted hover:bg-surface-muted"
                >
                  ‹
                </button>
                <button
                  type="button"
                  onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1))}
                  className="rounded px-1.5 py-0.5 text-ink-muted hover:bg-surface-muted"
                >
                  ›
                </button>
              </div>
            </div>
            <div className="grid grid-cols-7 text-center text-[10px] font-medium text-ink-subtle">
              {WEEKDAYS.map((w) => (
                <div key={w} className="py-1">{w[0]}</div>
              ))}
            </div>
            <div className="grid grid-cols-7 gap-0.5 text-center text-[11px]">
              {monthDays.map((day) => {
                const ymd = ymdInTz(day, timeZone);
                const isToday = ymd === todayYmd;
                const isSelected = ymd === ymdInTz(cursor, timeZone);
                const inMonth = day.getMonth() === cursor.getMonth();
                const hasClass = (eventsByDay.get(ymd)?.length ?? 0) > 0;
                return (
                  <button
                    key={ymd}
                    type="button"
                    onClick={() => {
                      setCursor(day);
                      if (view === 'month') setView('day');
                    }}
                    className={`relative flex h-7 w-7 flex-col items-center justify-center rounded-full transition-colors ${
                      isToday
                        ? 'bg-primary-600 font-semibold text-white'
                        : isSelected
                          ? 'bg-primary-600/15 font-semibold text-primary-700'
                          : inMonth
                            ? 'text-ink hover:bg-surface-muted'
                            : 'text-ink-subtle hover:bg-surface-muted'
                    }`}
                  >
                    <span>{day.getDate()}</span>
                    {hasClass && !isToday && (
                      <span className="absolute bottom-0.5 h-1 w-1 rounded-full bg-primary-600" />
                    )}
                  </button>
                );
              })}
            </div>
            <div className="mt-3 grid grid-cols-3 gap-1.5 border-t border-line pt-3 text-center">
              <div className="rounded-md bg-surface-muted/60 px-1 py-1.5">
                <div className="text-sm font-bold text-primary-600">{scheduleStats.today}</div>
                <div className="text-[10px] text-ink-subtle">Today</div>
              </div>
              <div className="rounded-md bg-surface-muted/60 px-1 py-1.5">
                <div className="text-sm font-bold text-ink">{scheduleStats.scheduled}</div>
                <div className="text-[10px] text-ink-subtle">Upcoming</div>
              </div>
              <div className="rounded-md bg-surface-muted/60 px-1 py-1.5">
                <div className="text-sm font-bold text-success">{scheduleStats.completed}</div>
                <div className="text-[10px] text-ink-subtle">Done</div>
              </div>
            </div>
            {canAdminEdit && onCreateClass && batches.length > 0 && (
              <p className="mt-3 border-t border-line pt-2 text-[11px] text-ink-subtle">
                Tip: Click any empty time slot to schedule, or drag a scheduled class to move it.
              </p>
            )}
          </div>
        )}

        <div className="min-w-0">
          {/* DAY & WEEK PIXEL-POSITIONED TIME GRID */}
          {(view === 'day' || view === 'week') && (
            <div className="overflow-hidden rounded-xl border border-line bg-surface">
              {/* Day Headers + Holiday/Leave Strips */}
              <div
                className="grid border-b border-line bg-surface-muted/50 text-xs"
                style={{ gridTemplateColumns: `56px repeat(${visibleGridDays.length}, minmax(0, 1fr))` }}
              >
                <div className="p-2 text-[11px] text-ink-subtle">IST</div>
                {visibleGridDays.map((day) => {
                  const ymd = ymdInTz(day, timeZone);
                  const isToday = ymd === todayYmd;
                  const dayHolidays = holidaysByDay.get(ymd) ?? [];
                  const dayLeaves = leaves.filter((l) => l.startDate <= ymd && ymd <= l.endDate);
                  return (
                    <div
                      key={ymd}
                      className={`border-l border-line px-2 py-1.5 text-center ${
                        isToday ? 'bg-primary-600/10' : ''
                      }`}
                    >
                      <div className={`font-semibold ${isToday ? 'text-primary-700' : 'text-ink'}`}>
                        {WEEKDAYS[day.getDay()]} {day.getDate()}
                      </div>
                      {dayHolidays.map((h) => (
                        <div
                          key={h.id}
                          className="mt-0.5 truncate rounded bg-amber-500/15 px-1 text-[10px] font-medium text-amber-700 dark:text-amber-300"
                          title={h.name}
                        >
                          {h.name}
                        </div>
                      ))}
                      {dayLeaves.slice(0, 1).map((l) => (
                        <div
                          key={l.id}
                          className="mt-0.5 truncate rounded bg-rose-500/10 px-1 text-[10px] font-medium text-rose-700 dark:text-rose-300"
                          title={`${l.teacherName} on leave`}
                        >
                          Leave: {l.teacherName}
                        </div>
                      ))}
                    </div>
                  );
                })}
              </div>

              {/* Scrollable 24h Time Grid */}
              <div ref={timeGridScrollRef} className="max-h-[620px] overflow-y-auto">
                <div
                  className="relative grid"
                  style={{
                    gridTemplateColumns: `56px repeat(${visibleGridDays.length}, minmax(0, 1fr))`,
                    height: `${24 * HOUR_PX}px`,
                  }}
                >
                  {/* Hour Labels */}
                  <div className="relative border-r border-line bg-surface-muted/20">
                    {HOURS.map((h) => (
                      <div
                        key={h}
                        style={{ height: `${HOUR_PX}px` }}
                        className="pr-2 pt-0.5 text-right text-[10px] text-ink-subtle"
                      >
                        {h === 0 ? '' : h === 12 ? '12 PM' : h > 12 ? `${h - 12} PM` : `${h} AM`}
                      </div>
                    ))}
                  </div>

                  {/* Day Columns */}
                  {visibleGridDays.map((day) => {
                    const ymd = ymdInTz(day, timeZone);
                    const isToday = ymd === todayYmd;
                    const dayEvents = eventsByDay.get(ymd) ?? [];

                    const spans: PositionedEvent[] = dayEvents.map((ev) => {
                      const hm = hmInTz(new Date(ev.scheduledAtIso), timeZone);
                      return {
                        id: ev.displayKey ?? ev.id,
                        startMin: hm.totalMin,
                        endMin: Math.min(24 * 60, hm.totalMin + Math.max(20, ev.durationMinutes)),
                        event: ev,
                        startLabel: hm.label,
                      };
                    });
                    const clusters = groupOverlappingSpans(spans);

                    return (
                      <div
                        key={ymd}
                        onClick={(e) => {
                          if (!canAdminEdit || !onCreateClass || batches.length === 0) return;
                          const rect = e.currentTarget.getBoundingClientRect();
                          const offsetPx = e.clientY - rect.top;
                          const snapped = snapQuarterMinute(offsetPx / PX_PER_MIN);
                          openCreateModal(ymd, minuteToHm(snapped));
                        }}
                        onDragOver={(e) => {
                          if (!canAdminEdit || !onReschedule || !draggingRef.current) return;
                          e.preventDefault();
                          const rect = e.currentTarget.getBoundingClientRect();
                          const offsetPx = e.clientY - rect.top;
                          const snapped = snapQuarterMinute(
                            offsetPx / PX_PER_MIN - draggingRef.current.grabOffsetMin,
                          );
                          setDragPreview({ ymd, minute: snapped });
                        }}
                        onDragLeave={() => setDragPreview(null)}
                        onDrop={(e) => {
                          e.preventDefault();
                          const active = draggingRef.current;
                          draggingRef.current = null;
                          setDragPreview(null);
                          if (!active || !canAdminEdit || !onReschedule) return;
                          if (ymd < todayYmd || isPastEvent(active.event)) return;
                          const rect = e.currentTarget.getBoundingClientRect();
                          const offsetPx = e.clientY - rect.top;
                          const snapped = snapQuarterMinute(offsetPx / PX_PER_MIN - active.grabOffsetMin);
                          setPendingMove({
                            event: active.event,
                            toDate: ymd,
                            toTime: minuteToHm(snapped),
                          });
                        }}
                        className={`relative border-l border-line ${
                          canAdminEdit && onCreateClass ? 'cursor-crosshair' : ''
                        }`}
                      >
                        {/* Hour Grid Lines */}
                        {HOURS.map((h) => (
                          <div
                            key={h}
                            style={{ height: `${HOUR_PX}px` }}
                            className="border-b border-line/60"
                          />
                        ))}

                        {/* Live Red "Now" Line */}
                        {isToday && nowHm && (
                          <div
                            className="pointer-events-none absolute inset-x-0 z-20 flex items-center"
                            style={{ top: `${nowHm.totalMin * PX_PER_MIN}px` }}
                          >
                            <span className="-ml-1 h-2 w-2 rounded-full bg-danger" />
                            <div className="h-[2px] flex-1 bg-danger" />
                          </div>
                        )}

                        {/* Drag Drop Target Preview */}
                        {dragPreview && dragPreview.ymd === ymd && (
                          <div
                            className="pointer-events-none absolute inset-x-1 z-10 rounded border-2 border-dashed border-primary-600 bg-primary-600/10 px-1.5 py-0.5 text-[10px] font-semibold text-primary-700"
                            style={{
                              top: `${dragPreview.minute * PX_PER_MIN}px`,
                              height: `${HOUR_PX}px`,
                            }}
                          >
                            Move to {minuteToHm(dragPreview.minute)}
                          </div>
                        )}

                        {/* Positioned Event Blocks (grouped cleanly when overlapping) */}
                        {clusters.map((cluster) => {
                          const clusterKey = cluster.items.map((it) => it.id).join('|');
                          const clusterTopPx = cluster.startMin * PX_PER_MIN;
                          const clusterHeightPx = Math.max(28, (cluster.endMin - cluster.startMin) * PX_PER_MIN);
                          const activeCount = cluster.items.filter((it) => !it.event.movedFrom && it.event.status !== 'CANCELLED').length;
                          const totalCount = cluster.items.length;
                          const firstLabel = cluster.items[0]?.startLabel ?? '';
                          const lastLabel = cluster.items[cluster.items.length - 1]?.startLabel ?? '';
                          const timeRangeLabel =
                            firstLabel === lastLabel ? firstLabel : `${firstLabel} – ${lastLabel}`;

                          // Single event: full width
                          if (totalCount === 1) {
                            const onlyItem = cluster.items[0]!;
                            const onlyCanDrag =
                              canAdminEdit &&
                              Boolean(onReschedule) &&
                              !onlyItem.event.movedFrom &&
                              onlyItem.event.status === 'SCHEDULED' &&
                              !isPastEvent(onlyItem.event);
                            return (
                              <CalendarEventCard
                                key={onlyItem.id}
                                item={onlyItem}
                                leftStyle="2px"
                                widthStyle="calc(100% - 4px)"
                                canDrag={onlyCanDrag}
                                onDragStartEvent={handleDragStartEvent}
                                onDragEndEvent={handleDragEndEvent}
                                onSelectEvent={openEventModal}
                              />
                            );
                          }

                          // Week view (narrow columns): render a crisp stacked deck card for 2+ overlaps
                          if (view === 'week') {
                            return (
                              <button
                                key={clusterKey}
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setClusterModal({
                                    dateLabel: ymd,
                                    timeLabel: timeRangeLabel,
                                    items: cluster.items.map((it) => it.event),
                                  });
                                }}
                                style={{
                                  top: `${clusterTopPx}px`,
                                  height: `${clusterHeightPx}px`,
                                  left: '2px',
                                  width: 'calc(100% - 4px)',
                                }}
                                className="group absolute z-10 cursor-pointer text-left"
                                title={`${totalCount} classes around ${timeRangeLabel} — click to view all`}
                              >
                                <div className="pointer-events-none absolute inset-x-1 -bottom-0.5 top-1 rounded-md border border-primary-600/25 bg-primary-600/10" />
                                <div className="relative flex h-full flex-col justify-between overflow-hidden rounded-md border border-primary-600/45 bg-surface px-2 py-1 shadow-xs transition-all group-hover:border-primary-600 group-hover:bg-primary-600/10">
                                  <div className="flex items-center justify-between gap-1">
                                    <span className="truncate text-[11px] font-bold leading-tight text-primary-800">
                                      {totalCount} classes
                                    </span>
                                    <span className="shrink-0 rounded-full bg-primary-600 px-1.5 py-0.2 text-[9px] font-bold text-white">
                                      {activeCount > 0 ? activeCount : totalCount}
                                    </span>
                                  </div>
                                  {clusterHeightPx >= 36 && (
                                    <div className="truncate text-[10px] font-medium text-ink-muted">
                                      {timeRangeLabel}
                                    </div>
                                  )}
                                  {clusterHeightPx >= 52 && (
                                    <div className="truncate text-[9px] font-medium text-primary-700 group-hover:underline">
                                      View all →
                                    </div>
                                  )}
                                </div>
                              </button>
                            );
                          }

                          // Day view (wide column): side-by-side up to MAX_DAY_LANES, then a "+N more" card
                          const lanePlaced = computeOverlapLanes(cluster.items);
                          const visibleCols = Math.min(
                            MAX_DAY_LANES,
                            lanePlaced[0]?.cols ?? totalCount,
                          );
                          const showOverflow = (lanePlaced[0]?.cols ?? 0) > MAX_DAY_LANES;
                          const shown = showOverflow
                            ? lanePlaced.filter((p) => p.col < MAX_DAY_LANES - 1)
                            : lanePlaced;
                          const hidden = showOverflow
                            ? lanePlaced.filter((p) => p.col >= MAX_DAY_LANES - 1)
                            : [];
                          const colWidthPct = 100 / visibleCols;

                          return (
                            <div key={clusterKey}>
                              {shown.map(({ item, col }) => (
                                <CalendarEventCard
                                  key={item.id}
                                  item={item}
                                  leftStyle={`calc(${col * colWidthPct}% + 2px)`}
                                  widthStyle={`calc(${colWidthPct}% - 4px)`}
                                  canDrag={
                                    canAdminEdit &&
                                    Boolean(onReschedule) &&
                                    !item.event.movedFrom &&
                                    item.event.status === 'SCHEDULED' &&
                                    !isPastEvent(item.event)
                                  }
                                  onDragStartEvent={handleDragStartEvent}
                                  onDragEndEvent={handleDragEndEvent}
                                  onSelectEvent={openEventModal}
                                />
                              ))}
                              {showOverflow && hidden.length > 0 && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setClusterModal({
                                      dateLabel: ymd,
                                      timeLabel: timeRangeLabel,
                                      items: cluster.items.map((it) => it.event),
                                    });
                                  }}
                                  style={{
                                    top: `${clusterTopPx}px`,
                                    height: `${clusterHeightPx}px`,
                                    left: `calc(${(MAX_DAY_LANES - 1) * colWidthPct}% + 2px)`,
                                    width: `calc(${colWidthPct}% - 4px)`,
                                  }}
                                  className="absolute z-10 flex cursor-pointer flex-col items-center justify-center rounded-md border border-dashed border-primary-600/60 bg-primary-600/10 px-2 text-center text-primary-800 transition-colors hover:bg-primary-600/20"
                                >
                                  <span className="text-xs font-bold">+{hidden.length} more</span>
                                  <span className="text-[10px] text-ink-muted">Click to view all</span>
                                </button>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* MONTH VIEW */}
          {view === 'month' && (
            <div className="overflow-hidden rounded-xl border border-line bg-surface">
              <div className="grid grid-cols-7 border-b border-line bg-surface-muted/50 text-center text-xs font-medium text-ink-subtle">
                {WEEKDAYS.map((d) => (
                  <div key={d} className="py-2">
                    {d}
                  </div>
                ))}
              </div>
              <div className="grid grid-cols-7">
                {monthDays.map((day) => {
                  const ymd = ymdInTz(day, timeZone);
                  const isCurrentMonth = day.getMonth() === cursor.getMonth();
                  const isToday = ymd === todayYmd;
                  const dayEvents = eventsByDay.get(ymd) ?? [];
                  const dayHolidays = holidaysByDay.get(ymd) ?? [];
                  const dayLeaves = leaves.filter((l) => l.startDate <= ymd && ymd <= l.endDate);

                  return (
                    <div
                      key={ymd}
                      onClick={() => {
                        if (canAdminEdit && onCreateClass && batches.length > 0) {
                          setCreateSlot({ date: ymd, time: '17:00' });
                        }
                      }}
                      className={`min-h-[112px] border-b border-r border-line p-1.5 transition-colors ${
                        !isCurrentMonth ? 'bg-surface-muted/30 text-ink-subtle' : 'bg-surface'
                      } ${canAdminEdit && onCreateClass ? 'cursor-pointer hover:bg-surface-muted/20' : ''}`}
                    >
                      <div className="mb-1 flex items-center justify-between">
                        <span
                          className={`inline-flex h-6 w-6 items-center justify-center rounded-full text-xs font-medium ${
                            isToday ? 'bg-primary-600 text-white' : 'text-ink'
                          }`}
                        >
                          {day.getDate()}
                        </span>
                        {dayEvents.length > 0 && (
                          <span className="text-[10px] text-ink-subtle">{dayEvents.length}</span>
                        )}
                      </div>

                      <div className="space-y-1">
                        {dayHolidays.map((h) => (
                          <div
                            key={h.id}
                            className="truncate rounded bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-medium text-amber-700 dark:text-amber-300"
                            title={h.name}
                          >
                            Holiday: {h.name}
                          </div>
                        ))}
                        {dayLeaves.slice(0, 1).map((l) => (
                          <div
                            key={l.id}
                            className="truncate rounded bg-rose-500/10 px-1.5 py-0.5 text-[10px] font-medium text-rose-700 dark:text-rose-300"
                            title={`${l.teacherName} on leave`}
                          >
                            Leave: {l.teacherName}
                          </div>
                        ))}
                        {dayEvents.slice(0, 3).map((ev) => {
                          const t = hmInTz(new Date(ev.scheduledAtIso), timeZone);
                          return (
                            <button
                              key={ev.displayKey ?? ev.id}
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                openEventModal(ev.sourceEvent ?? ev);
                              }}
                              className={`block w-full truncate rounded border px-1.5 py-0.5 text-left text-[11px] font-medium transition-opacity hover:opacity-80 ${eventPillClass(ev.status, ev.kind, ev.topic)}`}
                              title={`${ev.movedFrom ? 'Moved from · ' : ''}${t.label} · ${ev.batchName} (${ev.teacherName})`}
                            >
                              {ev.movedFrom ? 'Moved · ' : ''}
                              {t.label} {ev.batchName}
                            </button>
                          );
                        })}
                        {dayEvents.length > 3 && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setCursor(day);
                              setView('day');
                            }}
                            className="w-full text-left text-[10px] font-medium text-primary-600 hover:underline"
                          >
                            +{dayEvents.length - 3} more
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* AGENDA VIEW */}
          {view === 'agenda' && (
            <div className="space-y-3">
              {agendaDays.length === 0 ? (
                <div className="rounded-xl border border-line bg-surface p-6 text-center text-sm text-ink-muted">
                  No classes in this window.
                </div>
              ) : (
                agendaDays.map(([ymd, dayEvents]) => (
                  <div key={ymd} className="rounded-xl border border-line bg-surface p-4">
                    <div className="mb-2 flex items-center justify-between">
                      <h3 className="text-sm font-semibold text-ink">
                        {ymd === todayYmd ? `Today (${ymd})` : ymd}
                      </h3>
                      <span className="text-xs text-ink-subtle">{dayEvents.length} classes</span>
                    </div>
                    <div className="space-y-2">
                      {dayEvents.map((ev) => {
                        const t = hmInTz(new Date(ev.scheduledAtIso), timeZone);
                        return (
                          <div
                            key={ev.displayKey ?? ev.id}
                            onClick={() => openEventModal(ev.sourceEvent ?? ev)}
                            className={`flex cursor-pointer flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm hover:bg-surface-muted/50 ${
                              ev.movedFrom ? 'border-danger-line bg-danger-soft/40 opacity-85' : 'border-line'
                            }`}
                          >
                            <div>
                              <div className={`font-medium ${ev.movedFrom ? 'text-danger line-through' : 'text-ink'}`}>
                                {t.label} · {ev.batchName}
                              </div>
                              <div className="text-xs text-ink-subtle">
                                {ev.teacherName} · {ev.durationMinutes} min
                                {ev.topic ? ` · ${ev.topic}` : ''}
                              </div>
                            </div>
                            <Badge
                              variant={
                                ev.movedFrom
                                  ? 'danger'
                                  : ev.status === 'COMPLETED'
                                    ? 'success'
                                    : ev.status === 'CANCELLED'
                                      ? 'neutral'
                                      : 'info'
                              }
                            >
                              {ev.movedFrom ? 'Moved' : ev.status}
                            </Badge>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </div>

      {/* DRAG-AND-DROP MOVE CONFIRMATION MODAL */}
      {canAdminEdit && pendingMove && onReschedule && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          onClick={() => setPendingMove(null)}
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-line bg-surface p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="text-base font-semibold text-ink">Confirm class move</h3>
            <p className="mt-1 text-xs text-ink-muted">
              Move <strong>{pendingMove.event.batchName}</strong> to{' '}
              <strong>{pendingMove.toDate}</strong> at <strong>{pendingMove.toTime} IST</strong>?
            </p>
            <form
              action={async (fd) => {
                await onReschedule(fd);
                setPendingMove(null);
              }}
              className="mt-4 flex justify-end gap-2"
            >
              <input type="hidden" name="id" value={pendingMove.event.id} />
              <input type="hidden" name="date" value={pendingMove.toDate} />
              <input type="hidden" name="time" value={pendingMove.toTime} />
              <Button type="button" variant="ghost" size="sm" onClick={() => setPendingMove(null)}>
                Cancel
              </Button>
              <Button type="submit" size="sm">Move class</Button>
            </form>
          </div>
        </div>
      )}

      {/* OVERLAPPING CLASSES CLUSTER MODAL */}
      {clusterModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          onClick={() => setClusterModal(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-line bg-surface p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold text-ink">
                  {clusterModal.items.length} classes · {clusterModal.timeLabel}
                </h3>
                <p className="mt-0.5 text-xs text-ink-subtle">{clusterModal.dateLabel}</p>
              </div>
              <button
                type="button"
                onClick={() => setClusterModal(null)}
                className="rounded-md px-2 py-1 text-sm text-ink-subtle hover:bg-surface-muted"
              >
                ✕
              </button>
            </div>
            <div className="mt-3 max-h-[60vh] space-y-2 overflow-y-auto pr-1">
              {clusterModal.items.map((ev) => {
                const t = hmInTz(new Date(ev.scheduledAtIso), timeZone);
                return (
                  <button
                    key={ev.displayKey ?? ev.id}
                    type="button"
                    onClick={() => {
                      setClusterModal(null);
                      openEventModal(ev.sourceEvent ?? ev);
                    }}
                    className={`flex w-full cursor-pointer items-start justify-between gap-3 rounded-xl border px-3 py-2.5 text-left transition-colors hover:bg-surface-muted/60 ${
                      ev.movedFrom
                        ? 'border-danger-line bg-danger-soft/40 opacity-85'
                        : 'border-line bg-surface'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <div
                        className={`truncate text-sm font-semibold ${
                          ev.movedFrom ? 'text-danger line-through' : 'text-ink'
                        }`}
                      >
                        {ev.batchName}
                        {ev.topic ? ` — ${ev.topic}` : ''}
                      </div>
                      <div className="mt-0.5 truncate text-xs text-ink-muted">
                        {t.label} · {ev.durationMinutes} min · {ev.teacherName}
                      </div>
                      {ev.studentNames.length > 0 && (
                        <div className="mt-0.5 truncate text-[11px] text-ink-subtle">
                          {ev.studentNames.join(', ')}
                        </div>
                      )}
                    </div>
                    <Badge
                      variant={
                        ev.movedFrom
                          ? 'danger'
                          : ev.status === 'COMPLETED'
                            ? 'success'
                            : ev.status === 'CANCELLED'
                              ? 'neutral'
                              : 'info'
                      }
                    >
                      {ev.movedFrom ? 'Moved' : ev.status}
                    </Badge>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* EVENT DETAIL MODAL */}
      {selectedEvent && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          onClick={() => setSelectedEvent(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-line bg-surface p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-1.5">
                  <Badge
                    variant={
                      selectedEvent.status === 'COMPLETED'
                        ? 'success'
                        : selectedEvent.status === 'CANCELLED'
                          ? 'neutral'
                          : 'info'
                    }
                  >
                    {selectedEvent.status}
                  </Badge>
                  {selectedEvent.kind === 'TEST' && <Badge variant="info">Test</Badge>}
                  {selectedEvent.rescheduled && <Badge variant="warning">Rescheduled</Badge>}
                  {selectedEvent.pendingRescheduleAtIso && (
                    <Badge variant="warning">Move Requested</Badge>
                  )}
                </div>
                <h3 className="mt-2 text-lg font-semibold text-ink">{selectedEvent.batchName}</h3>
                <p className="text-xs text-ink-muted">
                  {ymdInTz(new Date(selectedEvent.scheduledAtIso), timeZone)} ·{' '}
                  {hmInTz(new Date(selectedEvent.scheduledAtIso), timeZone).label} ({selectedEvent.durationMinutes} min)
                </p>
                {selectedEvent.pendingRescheduleAtIso && (
                  <p className="mt-1 text-xs font-medium text-warning">
                    Requested new slot: {ymdInTz(new Date(selectedEvent.pendingRescheduleAtIso), timeZone)} ·{' '}
                    {hmInTz(new Date(selectedEvent.pendingRescheduleAtIso), timeZone).label} IST
                  </p>
                )}
                {selectedEvent.rescheduleHistory?.length > 0 && (
                  <div className="mt-2 rounded-md border border-danger-line/60 bg-danger-soft/40 px-2.5 py-2">
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-danger">
                      Previous {selectedEvent.rescheduleHistory.length === 1 ? 'date' : 'dates'}
                    </div>
                    <ul className="mt-1 space-y-0.5 text-xs text-danger/90">
                      {selectedEvent.rescheduleHistory.map((oldIso) => {
                        const oldDt = new Date(oldIso);
                        return (
                          <li key={oldIso} className="line-through">
                            {ymdInTz(oldDt, timeZone)} · {hmInTz(oldDt, timeZone).label}
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() => setSelectedEvent(null)}
                className="rounded-md px-2 py-1 text-sm text-ink-subtle hover:bg-surface-muted"
              >
                ✕
              </button>
            </div>

            <div className="mt-4 space-y-2 text-sm">
              <div>
                <span className="text-ink-subtle">Teacher: </span>
                <span className="font-medium text-ink">{selectedEvent.teacherName}</span>
              </div>
              {selectedEvent.studentNames.length > 0 && (
                <div>
                  <span className="text-ink-subtle">Students: </span>
                  <span className="text-ink">{selectedEvent.studentNames.join(', ')}</span>
                </div>
              )}
              {selectedEvent.topic && (
                <div>
                  <span className="text-ink-subtle">Topic: </span>
                  <span className="text-ink">{selectedEvent.topic}</span>
                </div>
              )}
            </div>

            <div className="mt-4 flex flex-wrap gap-2">
              {selectedEvent.joinUrl ? (
                <a
                  href={selectedEvent.joinUrl}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex h-9 items-center rounded-md bg-primary-600 px-3 text-xs font-medium text-white hover:bg-primary-700"
                >
                  Join Google Meet
                </a>
              ) : selectedEvent.status === 'SCHEDULED' ? (
                <span className="inline-flex h-9 items-center rounded-md border border-line bg-surface-muted px-3 text-xs text-ink-muted">
                  Meet link opens {JOIN_OPEN_MINUTES_BEFORE} min before class
                </span>
              ) : null}
              <Link
                href={batchHref(role, selectedEvent.batchId)}
                className="inline-flex h-9 items-center rounded-md border border-line bg-surface px-3 text-xs font-medium text-ink hover:bg-surface-muted"
              >
                Open batch
              </Link>
              {role === 'TEACHER' && (
                <Link
                  href={`/teacher/classes/${selectedEvent.id}/prep`}
                  className="inline-flex h-9 items-center rounded-md border border-line bg-surface px-3 text-xs font-medium text-ink hover:bg-surface-muted"
                >
                  Prep materials
                </Link>
              )}
            </div>

            {canAdminEdit && (onReschedule || onStatusChange) && (
              <div className="mt-4 space-y-3 border-t border-line pt-4">
                {onReschedule && selectedEvent.status === 'SCHEDULED' && !isPastEvent(selectedEvent) && (
                  <form
                    action={async (fd) => {
                      await onReschedule(fd);
                      setSelectedEvent(null);
                    }}
                    className="space-y-2"
                  >
                    <input type="hidden" name="id" value={selectedEvent.id} />
                    <div className="flex flex-wrap items-end gap-2">
                      <div>
                        <label className="block text-[11px] text-ink-subtle">Move to date</label>
                        <input
                          name="date"
                          type="date"
                          min={todayYmd}
                          value={rescheduleDate}
                          onChange={(e) => setRescheduleDate(e.target.value)}
                          required
                          className="h-8 rounded border border-line-strong bg-surface px-2 text-xs text-ink"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] text-ink-subtle">
                          {rescheduleDayInfo ? 'Available Time (IST)' : 'Time (IST)'}
                        </label>
                        {rescheduleDayInfo ? (
                          <select
                            name="time"
                            value={effectiveRescheduleTime}
                            onChange={(e) => setRescheduleTime(e.target.value)}
                            disabled={rescheduleDayInfo.slots.length === 0}
                            required
                            className="h-8 rounded border border-line-strong bg-surface px-2 text-xs text-ink disabled:opacity-50"
                          >
                            {rescheduleDayInfo.slots.length === 0 ? (
                              <option value="">No open slots</option>
                            ) : (
                              rescheduleDayInfo.slots.map((s) => (
                                <option key={s.hm} value={s.hm} disabled={s.booked}>
                                  {s.label}
                                </option>
                              ))
                            )}
                          </select>
                        ) : (
                          <input
                            name="time"
                            type="time"
                            value={rescheduleTime}
                            onChange={(e) => setRescheduleTime(e.target.value)}
                            required
                            className="h-8 rounded border border-line-strong bg-surface px-2 text-xs text-ink"
                          />
                        )}
                      </div>
                      <Button
                        type="submit"
                        size="sm"
                        disabled={
                          Boolean(rescheduleDayInfo?.blockedReason) ||
                          (Boolean(rescheduleDayInfo) && !effectiveRescheduleTime)
                        }
                      >
                        Reschedule
                      </Button>
                    </div>
                    {rescheduleDayInfo?.blockedReason && (
                      <p className="text-[11px] font-medium text-amber-700">
                        {rescheduleDayInfo.blockedReason}
                      </p>
                    )}
                  </form>
                )}

                {onStatusChange && (
                  <div className="flex flex-wrap gap-2">
                    {selectedEvent.status === 'SCHEDULED' && (
                      <>
                        <form
                          action={async (fd) => {
                            await onStatusChange(fd);
                            setSelectedEvent(null);
                          }}
                        >
                          <input type="hidden" name="id" value={selectedEvent.id} />
                          <input type="hidden" name="status" value="COMPLETED" />
                          <Button type="submit" size="sm" variant="secondary">Mark Completed</Button>
                        </form>
                        {!isPastEvent(selectedEvent) && (
                          <form
                            action={async (fd) => {
                              await onStatusChange(fd);
                              setSelectedEvent(null);
                            }}
                          >
                            <input type="hidden" name="id" value={selectedEvent.id} />
                            <input type="hidden" name="status" value="CANCELLED" />
                            <Button type="submit" size="sm" variant="ghost">Cancel Class</Button>
                          </form>
                        )}
                      </>
                    )}
                    {selectedEvent.status === 'CANCELLED' && (
                      <form
                        action={async (fd) => {
                          await onStatusChange(fd);
                          setSelectedEvent(null);
                        }}
                      >
                        <input type="hidden" name="id" value={selectedEvent.id} />
                        <input type="hidden" name="status" value="SCHEDULED" />
                        <Button type="submit" size="sm" variant="secondary">Restore Class</Button>
                      </form>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ADMIN QUICK SCHEDULE MODAL */}
      {canAdminEdit && createSlot && onCreateClass && batches.length > 0 && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          onClick={() => setCreateSlot(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-line bg-surface p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold text-ink">
                Schedule on {modalDate || createSlot.date}
              </h3>
              <button
                type="button"
                onClick={() => setCreateSlot(null)}
                className="rounded-md px-2 py-1 text-sm text-ink-subtle hover:bg-surface-muted"
              >
                ✕
              </button>
            </div>
            <form
              action={async (fd) => {
                await onCreateClass(fd);
                setCreateSlot(null);
              }}
              className="mt-4 space-y-3"
            >
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-ink-muted">Batch</label>
                  <select
                    name="batchId"
                    value={selectedModalBatch?.id ?? ''}
                    onChange={(e) => {
                      const next = batches.find((b) => b.id === e.target.value);
                      setModalBatchId(e.target.value);
                      if (next?.durationMinutes) setModalDuration(next.durationMinutes);
                    }}
                    required
                    className="mt-1 h-9 w-full rounded-md border border-line-strong bg-surface px-3 text-sm text-ink"
                  >
                    {batches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-ink-muted">Type</label>
                  <select
                    name="kind"
                    defaultValue="CLASS"
                    className="mt-1 h-9 w-full rounded-md border border-line-strong bg-surface px-3 text-sm text-ink"
                  >
                    <option value="CLASS">Class</option>
                    <option value="TEST">Test / Assessment</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-ink-muted">Date (IST)</label>
                  <input
                    name="date"
                    type="date"
                    value={modalDate || createSlot.date}
                    onChange={(e) => setModalDate(e.target.value)}
                    required
                    className="mt-1 h-9 w-full rounded-md border border-line-strong bg-surface px-2 text-xs text-ink"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-ink-muted">
                    {modalDayInfo ? 'Available Time' : 'Time (IST)'}
                  </label>
                  {modalDayInfo ? (
                    <select
                      name="time"
                      value={effectiveModalTime}
                      onChange={(e) => setModalTime(e.target.value)}
                      disabled={modalDayInfo.slots.length === 0}
                      required
                      className="mt-1 h-9 w-full rounded-md border border-line-strong bg-surface px-2 text-xs text-ink disabled:opacity-50"
                    >
                      {modalDayInfo.slots.length === 0 ? (
                        <option value="">No open slots</option>
                      ) : (
                        modalDayInfo.slots.map((s) => (
                          <option key={s.hm} value={s.hm} disabled={s.booked}>
                            {s.label}
                          </option>
                        ))
                      )}
                    </select>
                  ) : (
                    <input
                      name="time"
                      type="time"
                      value={modalTime || createSlot.time}
                      onChange={(e) => setModalTime(e.target.value)}
                      required
                      className="mt-1 h-9 w-full rounded-md border border-line-strong bg-surface px-2 text-xs text-ink"
                    />
                  )}
                </div>
                <div>
                  <label className="block text-xs font-medium text-ink-muted">Duration (m)</label>
                  <input
                    name="durationMinutes"
                    type="number"
                    min={15}
                    max={240}
                    value={modalDuration}
                    onChange={(e) => setModalDuration(Number(e.target.value) || 60)}
                    required
                    className="mt-1 h-9 w-full rounded-md border border-line-strong bg-surface px-2 text-xs text-ink"
                  />
                </div>
              </div>
              {modalDayInfo?.blockedReason && (
                <p className="rounded-md border border-warning-line bg-warning-soft px-3 py-2 text-xs font-medium text-warning">
                  {modalDayInfo.blockedReason}
                </p>
              )}
              {!modalDayInfo?.blockedReason &&
                modalDayInfo &&
                createSlot.time !== effectiveModalTime &&
                effectiveModalTime && (
                  <p className="text-[11px] text-ink-muted">
                    Clicked slot ({createSlot.time}) is unavailable for teacher/students — snapped to open slot.
                  </p>
                )}
              <div>
                <label className="block text-xs font-medium text-ink-muted">Topic (optional)</label>
                <input
                  name="topic"
                  placeholder="e.g. Quadratic Equations"
                  className="mt-1 h-9 w-full rounded-md border border-line-strong bg-surface px-3 text-sm text-ink"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <Button type="button" variant="ghost" size="sm" onClick={() => setCreateSlot(null)}>
                  Cancel
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  disabled={
                    Boolean(modalDayInfo?.blockedReason) ||
                    (Boolean(modalDayInfo) && !effectiveModalTime)
                  }
                >
                  Schedule
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
