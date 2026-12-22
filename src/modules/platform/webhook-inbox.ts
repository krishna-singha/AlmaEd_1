import type { DbClient } from './prisma';

/**
 * Atomically claims a webhook event by (provider, eventId).
 * Returns true if this is the first time seeing the event, false if it is a duplicate.
 */
export async function claimWebhookEvent(
  db: DbClient,
  provider: 'google' | 'razorpay' | 'resend',
  eventId: string,
): Promise<boolean> {
  const res = await db.webhookEvent.createMany({
    data: [{ provider, eventId }],
    skipDuplicates: true,
  });
  return res.count === 1;
}
