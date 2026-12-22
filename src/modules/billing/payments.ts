import type { PaymentMethod } from '@prisma/client';
import { prisma } from '@/modules/platform/prisma';
import { enqueueOutboxEvent } from '@/modules/platform/outbox';
import { recordAudit } from '@/modules/platform/audit';
import { fromIstDateTime } from '@/shared/ist';

export async function createFeeRequest(input: {
  studentId: string;
  teacherId: string;
  amount: number;
  note?: string;
  dueAt?: Date;
  actorId: string;
}) {
  if (input.amount <= 0) throw new Error('Amount must be positive');
  const amountPaise = Math.round(input.amount * 100);

  return prisma.payment.create({
    data: {
      studentId: input.studentId,
      teacherId: input.teacherId,
      amountPaise,
      note: input.note?.trim() ?? null,
      dueAt: input.dueAt ?? null,
      recordedById: input.actorId,
    },
    select: { id: true, amountPaise: true },
  });
}

export async function markPaymentPaidByAdmin(input: {
  paymentId: string;
  reference?: string;
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const payment = await tx.payment.findUnique({
      where: { id: input.paymentId },
      select: { id: true, studentId: true, status: true },
    });
    if (!payment) throw new Error('Payment not found');
    if (payment.status === 'PAID') return { alreadyPaid: true };

    await tx.payment.update({
      where: { id: payment.id },
      data: {
        status: 'PAID',
        parentPaidAt: new Date(),
        ...(input.reference ? { parentReference: input.reference } : {}),
      },
    });

    await enqueueOutboxEvent(tx, 'payment.paid', {
      paymentId: payment.id,
      studentId: payment.studentId,
    });
    await recordAudit(tx, input.actorId, 'payment', `Marked payment ${payment.id} PAID`);
    return { alreadyPaid: false };
  });
}

export async function calculateMonthlyTeacherPayout(teacherId: string, monthYm: string) {
  const start = fromIstDateTime(`${monthYm}-01`, '00:00');
  const [y, m] = monthYm.split('-').map(Number);
  if (!y || !m) throw new Error(`Invalid month: ${monthYm}`);
  const nextMonth = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
  const end = fromIstDateTime(`${nextMonth}-01`, '00:00');
  const now = new Date();

  const [rate, endedClasses, upcomingClasses, payouts] = await Promise.all([
    prisma.teacherPayRate.findUnique({ where: { teacherId }, select: { perClass: true } }),
    prisma.class.count({
      where: {
        teacherId,
        scheduledAt: { gte: start, lt: end },
        OR: [
          { status: 'COMPLETED' },
          { status: 'SCHEDULED', scheduledAt: { lt: now } },
        ],
      },
    }),
    prisma.class.count({
      where: {
        teacherId,
        status: 'SCHEDULED',
        scheduledAt: { gte: start < now ? now : start, lt: end },
      },
    }),
    prisma.teacherPayout.findMany({
      where: { teacherId, month: monthYm },
      select: { classes: true, amount: true },
    }),
  ]);

  const perClass = rate?.perClass ?? 0;
  const grossAmount = endedClasses * perClass;
  const paidClasses = payouts.reduce((s, p) => s + p.classes, 0);
  const paidAmount = payouts.reduce((s, p) => s + p.amount, 0);
  const balanceDue = Math.max(0, grossAmount - paidAmount);
  const unpaidClasses =
    perClass > 0 ? Math.ceil(balanceDue / perClass) : Math.max(0, endedClasses - paidClasses);

  return {
    teacherId,
    month: monthYm,
    classes: endedClasses,
    upcomingClasses,
    perClass,
    amount: grossAmount,
    paidClasses,
    paidAmount,
    unpaidClasses,
    balanceDue,
  };
}

export async function recordTeacherPayout(input: {
  teacherId: string;
  month: string;
  classes: number;
  rateSnapshot: number;
  amount: number;
  method?: PaymentMethod;
  reference?: string | null;
  note?: string | null;
  actorId: string;
}) {
  if (input.classes < 0 || input.amount <= 0) {
    throw new Error('Payout amount must be positive');
  }
  const method: PaymentMethod = input.method ?? 'UPI';
  return prisma.$transaction(async (tx) => {
    const payout = await tx.teacherPayout.create({
      data: {
        teacherId: input.teacherId,
        month: input.month,
        classes: input.classes,
        rateSnapshot: input.rateSnapshot,
        amount: input.amount,
        method,
        reference: input.reference?.trim() || null,
        note: input.note?.trim() || null,
        recordedById: input.actorId,
      },
    });
    await recordAudit(
      tx,
      input.actorId,
      'payout.recorded',
      `Recorded ${input.month} ${method} payout for ${input.teacherId}: ₹${input.amount} (${input.classes} classes)`,
    );
    return payout;
  });
}
