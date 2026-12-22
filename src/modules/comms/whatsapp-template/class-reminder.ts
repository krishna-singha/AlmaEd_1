import { formatWaWhen } from './core';

export function renderWaClassReminder(args: {
  recipientName: string;
  batchName: string;
  teacherName: string;
  startsAt: Date;
  durationMinutes: number;
  joinUrl: string;
  leadLabel?: string;
  topic?: string | null;
  timeZone?: string;
}): string {
  const when = formatWaWhen(args.startsAt, args.timeZone);
  const lead = args.leadLabel ?? 'in 30 minutes';
  const lines = [
    `*AlmaED Class Reminder*`,
    `Hi ${args.recipientName}, your *${args.batchName}* class starts *${lead}*.`,
    ``,
    `• *When:* ${when}`,
    `• *Teacher:* ${args.teacherName}`,
    `• *Duration:* ${args.durationMinutes} min`,
  ];
  if (args.topic?.trim()) {
    lines.push(`• *Topic:* ${args.topic.trim()}`);
  }
  lines.push(``, `Join class: ${args.joinUrl}`);
  return lines.join('\n');
}
