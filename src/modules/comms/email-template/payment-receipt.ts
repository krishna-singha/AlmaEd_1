import { formatInr, formatWhen, renderEmail, type DetailRow, type RenderedEmail } from './core';

export function renderPaymentReceiptEmail(args: {
  baseUrl?: string;
  recipientName: string;
  studentName: string;
  amountPaise: number;
  paidAt: Date;
  invoiceNumber: string;
  label?: string;
  methodLabel?: string;
  invoiceUrl: string;
}): RenderedEmail {
  const amount = formatInr(args.amountPaise);
  const details: DetailRow[] = [
    { label: 'Amount paid', value: amount },
    { label: 'Student', value: args.studentName },
    { label: 'Paid on', value: formatWhen(args.paidAt) },
    { label: 'Invoice no.', value: args.invoiceNumber },
  ];
  if (args.label) details.splice(2, 0, { label: 'For', value: args.label });
  if (args.methodLabel) details.push({ label: 'Method', value: args.methodLabel });

  return renderEmail({
    baseUrl: args.baseUrl,
    subject: `Payment received: ${amount} (${args.invoiceNumber})`,
    preheader: `Thank you. Your invoice ${args.invoiceNumber} is ready.`,
    accent: 'success',
    heading: 'Payment received. Thank you!',
    greeting: `Hi ${args.recipientName},`,
    text: `We have received your payment for ${args.studentName}. Your invoice is ready to view and download.`,
    details,
    cta: { label: 'View invoice', url: args.invoiceUrl },
    footer: {
      reason: 'You are receiving this receipt because a payment was made on your account.',
      securityNote: true,
    },
  });
}
