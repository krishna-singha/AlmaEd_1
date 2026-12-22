const IST_OFFSET_MS = 330 * 60 * 1000;

export function toIstDate(utc: Date): Date {
  return new Date(utc.getTime() + IST_OFFSET_MS);
}

export function formatIstDay(utc: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(utc);
}

export function formatIstTime(utc: Date, timeZone = 'Asia/Kolkata'): string {
  return new Intl.DateTimeFormat('en-IN', {
    timeZone,
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(utc);
}

export function istMonthKey(utc: Date): string {
  return formatIstDay(utc).slice(0, 7);
}

/**
 * Converts an IST calendar date ("YYYY-MM-DD") and time ("HH:MM") into a UTC Date.
 */
export function fromIstDateTime(dateYmd: string, timeHm: string): Date {
  const iso = `${dateYmd}T${timeHm}:00+05:30`;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error(`Invalid IST date/time: ${dateYmd} ${timeHm}`);
  }
  return parsed;
}
