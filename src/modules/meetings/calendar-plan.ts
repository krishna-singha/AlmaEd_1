import { createHash } from 'node:crypto';

export const CALENDAR_SYNC_WINDOW_DAYS = 30;
export const CALENDAR_ENDED_LOOKBACK_DAYS = 2;

export interface GoogleCalendarEventPayload {
  summary: string;
  description: string;
  location: string;
  start: { dateTime: string; timeZone: string };
  end: { dateTime: string; timeZone: string };
  colorId?: string;
}

export interface WantCalendarEvent {
  key: string; // `${classId}:${userId}`
  classId: string;
  userId: string;
  calendarId: string;
  scheduledAt: Date;
  ended: boolean;
  payload: GoogleCalendarEventPayload;
  hash: string;
}

export interface HaveCalendarEvent {
  classId: string;
  userId: string;
  calendarId: string | null;
  eventId: string;
  hash: string;
  classStatus: string | null;
  classScheduledAt: Date | null;
  classDurationMinutes: number | null;
}

export type CalendarSyncOp =
  | { kind: 'delete'; have: HaveCalendarEvent }
  | { kind: 'update'; have: HaveCalendarEvent; want: WantCalendarEvent }
  | { kind: 'create'; want: WantCalendarEvent };

export function computeCalendarEventHash(payload: GoogleCalendarEventPayload): string {
  return createHash('sha256').update(JSON.stringify(payload)).digest('hex').slice(0, 24);
}

export function isClassEnded(
  scheduledAt: Date,
  durationMinutes: number,
  now = new Date(),
): boolean {
  return scheduledAt.getTime() + durationMinutes * 60_000 <= now.getTime();
}

/**
 * Pure diff planner between desired class events (`want`) and synced rows (`have`).
 * Priority order:
 *  0: delete unwanted upcoming events (cancelled, removed, or student/teacher unassigned)
 *  1: update changed upcoming events (rescheduled, topic/link changed, or calendar changed)
 *  2: create new upcoming events (soonest first)
 *  3: update recently ended classes to show "Ended · ..."
 *
 * Classes that already ended are kept in Google Calendar as history rather than deleted.
 */
export function planCalendarOps(
  want: WantCalendarEvent[],
  have: HaveCalendarEvent[],
  now = new Date(),
): CalendarSyncOp[] {
  const haveByKey = new Map(have.map((h) => [`${h.classId}:${h.userId}`, h]));
  const wantedKeys = new Set(want.map((w) => w.key));
  const ops: Array<{ op: CalendarSyncOp; rank: number; at: number }> = [];

  for (const row of have) {
    const key = `${row.classId}:${row.userId}`;
    if (wantedKeys.has(key)) continue;

    // Keep finished classes on the user's calendar as history unless they were cancelled/removed.
    const isCancelled = row.classStatus === 'CANCELLED' || row.classStatus === 'REMOVED';
    if (
      !isCancelled &&
      row.classScheduledAt &&
      row.classDurationMinutes !== null &&
      isClassEnded(row.classScheduledAt, row.classDurationMinutes, now)
    ) {
      continue;
    }

    ops.push({ op: { kind: 'delete', have: row }, rank: 0, at: 0 });
  }

  for (const w of want) {
    const existing = haveByKey.get(w.key);
    const at = w.scheduledAt.getTime();
    if (!existing) {
      if (!w.ended) {
        ops.push({ op: { kind: 'create', want: w }, rank: 2, at });
      }
    } else if (
      existing.hash !== w.hash ||
      (existing.calendarId !== null && existing.calendarId !== w.calendarId)
    ) {
      ops.push({ op: { kind: 'update', have: existing, want: w }, rank: w.ended ? 3 : 1, at });
    }
  }

  return ops
    .sort((a, b) => a.rank - b.rank || a.at - b.at)
    .map((entry) => entry.op);
}
