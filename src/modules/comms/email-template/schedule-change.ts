import { formatWhen, renderEmail, type DetailRow, type RenderedEmail } from './core';

export function renderScheduleChangeEmail(args: {
  baseUrl?: string;
  recipientName: string;
  forStudentName?: string;
  teacherName: string;
  kind: 'RESCHEDULED' | 'CANCELLED';
  oldStartsAt: Date;
  newStartsAt?: Date;
  reason?: string | null;
  calendarUrl: string;
  timeZone?: string;
}): RenderedEmail {
  const who = args.forStudentName ? `${args.forStudentName}'s class` : 'Your class';
  const rescheduled = args.kind === 'RESCHEDULED' && args.newStartsAt;
  const details: DetailRow[] = [
    { label: 'Teacher', value: args.teacherName },
    { label: 'Was', value: formatWhen(args.oldStartsAt, args.timeZone) },
  ];
  if (rescheduled) details.push({ label: 'Now', value: formatWhen(args.newStartsAt!, args.timeZone) });
  if (args.reason?.trim()) details.push({ label: 'Reason', value: args.reason.trim() });

  return renderEmail({
    baseUrl: args.baseUrl,
    subject: rescheduled ? `${who} has been rescheduled` : `${who} has been cancelled`,
    preheader: rescheduled
      ? `New time: ${formatWhen(args.newStartsAt!, args.timeZone)}`
      : `The class on ${formatWhen(args.oldStartsAt, args.timeZone)} will not take place`,
    accent: rescheduled ? 'default' : 'warning',
    greeting: `Hi ${args.recipientName},`,
    text: rescheduled
      ? 'The class time has changed. Please note the new time below; your calendar has been updated.'
      : 'This class has been cancelled. Fees are not affected unless your center tells you otherwise.',
    details,
    cta: { label: 'Open calendar', url: args.calendarUrl },
    footer: { reason: 'You are receiving this because this class involves you or your child.' },
  });
}
