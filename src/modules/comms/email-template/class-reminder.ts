import { formatWhen, renderEmail, type DetailRow, type RenderedEmail } from './core';

export function renderClassReminderEmail(args: {
  baseUrl?: string;
  recipientName: string;
  forStudentName?: string;
  teacherName: string;
  startsAt: Date;
  durationMinutes: number;
  topic?: string | null;
  joinUrl: string;
  leadLabel: string;
  timeZone?: string;
}): RenderedEmail {
  const who = args.forStudentName ? `${args.forStudentName}'s class` : 'Your class';
  const when = formatWhen(args.startsAt, args.timeZone);
  const details: DetailRow[] = [
    { label: 'When', value: when },
    { label: 'Teacher', value: args.teacherName },
    { label: 'Duration', value: `${args.durationMinutes} minutes` },
  ];
  if (args.topic?.trim()) details.push({ label: 'Topic', value: args.topic.trim() });

  return renderEmail({
    baseUrl: args.baseUrl,
    subject: `${who} starts ${args.leadLabel}`,
    preheader: `${when} with ${args.teacherName}`,
    greeting: `Hi ${args.recipientName},`,
    text: args.forStudentName
      ? `This is a reminder that ${args.forStudentName} has a live class ${args.leadLabel}.\n\nPlease make sure they join 5 minutes early with a notebook and a stable internet connection.`
      : `This is a reminder that your live class starts ${args.leadLabel}.\n\nPlease join 5 minutes early with your notebook and a stable internet connection.`,
    details,
    cta: {
      label: 'Join class',
      url: args.joinUrl,
      note: 'Sign in with the Google account your teacher invited. If you cannot get in, wait on the screen and your teacher will admit you.',
    },
    footer: { reason: 'You are receiving this class reminder because you are linked to this batch.' },
  });
}
