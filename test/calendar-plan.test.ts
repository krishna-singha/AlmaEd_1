import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeCalendarEventHash,
  planCalendarOps,
  type HaveCalendarEvent,
  type WantCalendarEvent,
} from '../src/modules/meetings/calendar-plan';

function makePayload(summary: string) {
  return {
    summary,
    description: 'Teacher: Alice',
    location: 'https://meet.google.com/abc-defg-hij',
    start: { dateTime: '2026-12-25T10:00:00.000Z', timeZone: 'Asia/Kolkata' },
    end: { dateTime: '2026-12-25T11:00:00.000Z', timeZone: 'Asia/Kolkata' },
  };
}

test('planCalendarOps prioritizes deletes, upcoming updates, creates, then ended updates and preserves ended history', () => {
  const now = new Date('2026-12-25T12:00:00.000Z');

  const upcomingCreatePayload = makePayload('Batch A');
  const upcomingUpdatePayload = makePayload('Batch B — Moved');
  const endedUpdatePayload = makePayload('Ended · Batch C');

  const want: WantCalendarEvent[] = [
    {
      key: 'cls-ended-update:u1',
      classId: 'cls-ended-update',
      userId: 'u1',
      calendarId: 'cal-1',
      scheduledAt: new Date('2026-12-25T09:00:00.000Z'),
      ended: true,
      payload: endedUpdatePayload,
      hash: computeCalendarEventHash(endedUpdatePayload),
    },
    {
      key: 'cls-create:u1',
      classId: 'cls-create',
      userId: 'u1',
      calendarId: 'cal-1',
      scheduledAt: new Date('2026-12-26T10:00:00.000Z'),
      ended: false,
      payload: upcomingCreatePayload,
      hash: computeCalendarEventHash(upcomingCreatePayload),
    },
    {
      key: 'cls-update:u1',
      classId: 'cls-update',
      userId: 'u1',
      calendarId: 'cal-1',
      scheduledAt: new Date('2026-12-27T10:00:00.000Z'),
      ended: false,
      payload: upcomingUpdatePayload,
      hash: computeCalendarEventHash(upcomingUpdatePayload),
    },
  ];

  const have: HaveCalendarEvent[] = [
    // Cancelled upcoming class -> must be deleted (rank 0)
    {
      classId: 'cls-cancelled',
      userId: 'u1',
      calendarId: 'cal-1',
      eventId: 'ev-cancelled',
      hash: 'old-hash',
      classStatus: 'CANCELLED',
      classScheduledAt: new Date('2026-12-28T10:00:00.000Z'),
      classDurationMinutes: 60,
    },
    // Past ended class outside want window -> must be preserved as history
    {
      classId: 'cls-old-history',
      userId: 'u1',
      calendarId: 'cal-1',
      eventId: 'ev-history',
      hash: 'old-hash',
      classStatus: 'SCHEDULED',
      classScheduledAt: new Date('2026-12-20T10:00:00.000Z'),
      classDurationMinutes: 60,
    },
    // Upcoming class with changed hash -> update (rank 1)
    {
      classId: 'cls-update',
      userId: 'u1',
      calendarId: 'cal-1',
      eventId: 'ev-update',
      hash: 'stale-hash',
      classStatus: 'SCHEDULED',
      classScheduledAt: new Date('2026-12-27T10:00:00.000Z'),
      classDurationMinutes: 60,
    },
    // Recently ended class needing "Ended" label -> update (rank 3)
    {
      classId: 'cls-ended-update',
      userId: 'u1',
      calendarId: 'cal-1',
      eventId: 'ev-ended',
      hash: 'stale-ended-hash',
      classStatus: 'SCHEDULED',
      classScheduledAt: new Date('2026-12-25T09:00:00.000Z'),
      classDurationMinutes: 60,
    },
  ];

  const ops = planCalendarOps(want, have, now);
  assert.deepEqual(
    ops.map((o) => `${o.kind}:${o.kind === 'delete' ? o.have.classId : o.want.classId}`),
    [
      'delete:cls-cancelled',
      'update:cls-update',
      'create:cls-create',
      'update:cls-ended-update',
    ],
  );
});
