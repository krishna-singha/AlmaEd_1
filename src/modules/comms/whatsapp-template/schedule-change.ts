import { formatWaWhen } from './core';

export function renderWaScheduleChange(args: {
  recipientName: string;
  batchName: string;
  kind: 'RESCHEDULED' | 'CANCELLED';
  oldStartsAt: Date;
  newStartsAt?: Date;
  calendarUrl: string;
  timeZone?: string;
}): string {
  const was = formatWaWhen(args.oldStartsAt, args.timeZone);
  if (args.kind === 'RESCHEDULED' && args.newStartsAt) {
    const nowStr = formatWaWhen(args.newStartsAt, args.timeZone);
    return [
      `*AlmaED Class Rescheduled*`,
      `Hi ${args.recipientName}, your *${args.batchName}* class moved from ${was} to *${nowStr}*.`,
      `Calendar: ${args.calendarUrl}`,
    ].join('\n');
  }
  return [
    `*AlmaED Class Cancelled*`,
    `Hi ${args.recipientName}, your *${args.batchName}* class on ${was} has been cancelled.`,
    `Calendar: ${args.calendarUrl}`,
  ].join('\n');
}
