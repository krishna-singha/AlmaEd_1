import type { DeliveryChannel, Prisma } from '@prisma/client';
import type { DbClient } from '@/modules/platform/prisma';

export interface ScheduleDeliveryInput {
  dedupeKey: string;
  channel: DeliveryChannel;
  classId?: string;
  expectedScheduledAt?: Date;
  userId: string;
  payload: Prisma.InputJsonObject;
  dueAt: Date;
  expiresAt: Date;
}

export interface ClaimedDelivery {
  id: string;
  dedupeKey: string;
  channel: DeliveryChannel;
  classId: string | null;
  expectedScheduledAt: Date | null;
  userId: string;
  payload: unknown;
  attempts: number;
}

export async function scheduleDelivery(db: DbClient, input: ScheduleDeliveryInput): Promise<void> {
  await db.delivery.createMany({
    data: [
      {
        dedupeKey: input.dedupeKey,
        channel: input.channel,
        classId: input.classId ?? null,
        expectedScheduledAt: input.expectedScheduledAt ?? null,
        userId: input.userId,
        payload: input.payload,
        dueAt: input.dueAt,
        expiresAt: input.expiresAt,
      },
    ],
    skipDuplicates: true,
  });
}

/**
 * Marks any overdue PENDING/SENDING deliveries as EXPIRED, then atomically claims due deliveries
 * using FOR UPDATE SKIP LOCKED with a 2-minute lease.
 */
export async function claimPendingDeliveries(
  db: DbClient,
  channel: DeliveryChannel,
  limit = 50,
): Promise<ClaimedDelivery[]> {
  await db.delivery.updateMany({
    where: {
      channel,
      status: { in: ['PENDING', 'SENDING'] },
      expiresAt: { lte: new Date() },
    },
    data: { status: 'EXPIRED', leaseUntil: null },
  });

  return db.$queryRaw<ClaimedDelivery[]>`
    UPDATE delivery
    SET status = 'SENDING',
        attempts = attempts + 1,
        "leaseUntil" = now() + interval '2 minutes'
    WHERE id IN (
      SELECT id FROM delivery
      WHERE channel = ${channel}::"DeliveryChannel"
        AND "dueAt" <= now()
        AND "expiresAt" > now()
        AND attempts < 5
        AND (status = 'PENDING' OR (status = 'SENDING' AND "leaseUntil" < now()))
      ORDER BY "dueAt" ASC
      LIMIT ${limit}
      FOR UPDATE SKIP LOCKED
    )
    RETURNING id, "dedupeKey", channel, "classId", "expectedScheduledAt", "userId", payload, attempts
  `;
}

export async function markDeliverySent(db: DbClient, id: string): Promise<void> {
  await db.delivery.update({
    where: { id },
    data: { status: 'SENT', sentAt: new Date(), leaseUntil: null },
  });
}

export async function markDeliveryFailed(
  db: DbClient,
  id: string,
  attempts: number,
  error: string,
): Promise<void> {
  await db.delivery.update({
    where: { id },
    data: {
      status: attempts >= 5 ? 'FAILED' : 'PENDING',
      leaseUntil: null,
      lastError: error.slice(0, 500),
    },
  });
}

export async function cancelClassDeliveries(db: DbClient, classId: string): Promise<void> {
  await db.delivery.updateMany({
    where: { classId, status: { in: ['PENDING', 'SENDING'] } },
    data: { status: 'CANCELLED', leaseUntil: null },
  });
}
