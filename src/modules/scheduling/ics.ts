export interface IcsEventInput {
  id: string;
  title: string;
  description?: string | null;
  location?: string | null;
  startsAt: Date;
  durationMinutes: number;
  cancelled?: boolean;
  sequence?: number;
}

function toIcsUtc(d: Date): string {
  return d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

function escapeIcs(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,');
}

export function buildCalendarIcs(events: IcsEventInput[], calendarName = 'AlmaEd Classes'): string {
  const nowStamp = toIcsUtc(new Date());
  const lines: string[] = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//AlmaEd//Class Calendar//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    `X-WR-CALNAME:${escapeIcs(calendarName)}`,
    'X-WR-TIMEZONE:Asia/Kolkata',
  ];

  for (const ev of events) {
    const endsAt = new Date(ev.startsAt.getTime() + ev.durationMinutes * 60_000);
    lines.push('BEGIN:VEVENT');
    lines.push(`UID:almaed-class-${ev.id}@almaed.app`);
    lines.push(`DTSTAMP:${nowStamp}`);
    lines.push(`DTSTART:${toIcsUtc(ev.startsAt)}`);
    lines.push(`DTEND:${toIcsUtc(endsAt)}`);
    lines.push(`SUMMARY:${escapeIcs(ev.title)}`);
    if (ev.description) {
      lines.push(`DESCRIPTION:${escapeIcs(ev.description)}`);
    }
    if (ev.location) {
      lines.push(`LOCATION:${escapeIcs(ev.location)}`);
    }
    lines.push(`STATUS:${ev.cancelled ? 'CANCELLED' : 'CONFIRMED'}`);
    if (ev.sequence !== undefined) {
      lines.push(`SEQUENCE:${ev.sequence}`);
    }
    lines.push('END:VEVENT');
  }

  lines.push('END:VCALENDAR');
  return `${lines.join('\r\n')}\r\n`;
}
