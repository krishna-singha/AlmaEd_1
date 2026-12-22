import { formatWaInr, formatWaWhen } from './core';

export function renderWaFeeReminder(args: {
  recipientName: string;
  studentName: string;
  amountPaise: number;
  dueDate: Date;
  payUrl: string;
  overdue?: boolean;
}): string {
  const amount = formatWaInr(args.amountPaise);
  const due = formatWaWhen(args.dueDate);
  return [
    args.overdue ? `*AlmaED Fee Overdue Reminder*` : `*AlmaED Fee Reminder*`,
    `Hi ${args.recipientName}, tuition fee of *${amount}* for *${args.studentName}* is ${args.overdue ? 'overdue' : 'due'} (${due}).`,
    `Pay securely: ${args.payUrl}`,
  ].join('\n');
}
