/**
 * Shared WhatsApp message formatting helpers.
 */

export function sanitizeWaText(raw: string): string {
  return String(raw ?? '').replace(/\r\n?/g, '\n').trim();
}

export function formatWaWhen(date: Date, timeZone = 'Asia/Kolkata'): string {
  const s = new Intl.DateTimeFormat('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZone,
  }).format(date);
  return timeZone === 'Asia/Kolkata' ? `${s} IST` : `${s} (${timeZone})`;
}

export function formatWaInr(paise: number): string {
  const rupees = paise / 100;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: paise % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(rupees);
}
