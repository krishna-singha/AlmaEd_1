import { formatDay, formatInr, renderEmail, type DetailRow, type RenderedEmail } from './core';

export function renderFeeReminderEmail(args: {
  baseUrl?: string;
  recipientName: string;
  studentName: string;
  amountPaise: number;
  dueDate: Date;
  label?: string;
  kind: 'upcoming' | 'due' | 'overdue';
  payUrl: string;
}): RenderedEmail {
  const amount = formatInr(args.amountPaise);
  const due = formatDay(args.dueDate);
  const subject =
    args.kind === 'upcoming'
      ? `Fee reminder: ${amount} due on ${due}`
      : args.kind === 'due'
        ? `Fee due today: ${amount}`
        : `Gentle reminder: ${amount} fee is overdue`;
  const lead =
    args.kind === 'upcoming'
      ? `A tuition fee installment for ${args.studentName} is coming up.`
      : args.kind === 'due'
        ? `A tuition fee installment for ${args.studentName} is due today.`
        : `A tuition fee installment for ${args.studentName} is now past its due date.`;
  const details: DetailRow[] = [
    { label: 'Student', value: args.studentName },
    { label: 'Amount', value: amount },
    { label: 'Due date', value: due },
  ];
  if (args.label) details.splice(1, 0, { label: 'For', value: args.label });

  return renderEmail({
    baseUrl: args.baseUrl,
    subject,
    preheader: `${amount} for ${args.studentName}, due ${due}`,
    accent: args.kind === 'overdue' ? 'warning' : 'default',
    greeting: `Hi ${args.recipientName},`,
    text: `${lead}\n\nIf you have already paid, thank you, and please ignore this message. If anything makes the payment difficult, reply to this email and we will be glad to help.`,
    details,
    cta: { label: 'Pay securely', url: args.payUrl, note: 'UPI, cards and netbanking are supported.' },
    footer: {
      reason: 'You are receiving this because you are the guardian contact for this student.',
      securityNote: true,
    },
  });
}
