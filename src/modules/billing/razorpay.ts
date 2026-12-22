import { prisma } from '@/modules/platform/prisma';
import { requireEnvKey } from '@/modules/platform/env';
import { claimWebhookEvent } from '@/modules/platform/webhook-inbox';
import { enqueueOutboxEvent } from '@/modules/platform/outbox';
import { verifyHmacSha256 } from '@/shared/crypto';

export function verifyRazorpaySignature(rawBody: string, signature: string): boolean {
  const secret = requireEnvKey('RAZORPAY_WEBHOOK_SECRET');
  return verifyHmacSha256(rawBody, signature, secret);
}

export interface RazorpayPaidPayload {
  eventId: string;
  paymentId: string;
  amountPaise: number;
  currency: string;
  referenceId: string;
}

/**
 * Atomically records a Razorpay payment: verifies amount, marks Payment PAID,
 * and emits an outbox event.
 */
export async function handleRazorpayPaid(payload: RazorpayPaidPayload): Promise<{ processed: boolean }> {
  if (payload.currency.toUpperCase() !== 'INR') {
    throw new Error(`Unexpected currency: ${payload.currency}`);
  }

  return prisma.$transaction(async (tx) => {
    const claimed = await claimWebhookEvent(tx, 'razorpay', payload.eventId);
    if (!claimed) return { processed: false };

    const payment = await tx.payment.findUnique({
      where: { id: payload.paymentId },
      select: { id: true, studentId: true, amountPaise: true, status: true },
    });

    if (!payment) {
      throw new Error(`Payment not found: ${payload.paymentId}`);
    }

    if (payment.amountPaise !== payload.amountPaise) {
      throw new Error(
        `Amount mismatch for ${payment.id}: expected ${payment.amountPaise}, got ${payload.amountPaise}`,
      );
    }

    if (payment.status !== 'PAID') {
      await tx.payment.update({
        where: { id: payment.id },
        data: {
          status: 'PAID',
          parentPaidAt: new Date(),
          parentReference: payload.referenceId,
        },
      });

      await enqueueOutboxEvent(tx, 'payment.paid', {
        paymentId: payment.id,
        studentId: payment.studentId,
      });
    }

    return { processed: true };
  });
}
