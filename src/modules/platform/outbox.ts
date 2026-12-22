import { type Prisma } from '@prisma/client';
import type { DbClient } from './prisma';

export type OutboxEventType =
  | 'class.scheduled'
  | 'class.rescheduled'
  | 'class.cancelled'
  | 'class.ended'
  | 'meet.notes.ready'
  | 'payment.paid'
  | 'doubt.created';

export async function enqueueOutboxEvent(
  db: DbClient,
  eventType: OutboxEventType,
  payload: Prisma.InputJsonObject,
): Promise<string> {
  const row = await db.outbox.create({
    data: { eventType, payload },
    select: { id: true },
  });
  return row.id;
}

export async function markOutboxPublished(db: DbClient, ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  await db.outbox.updateMany({
    where: { id: { in: ids }, publishedAt: null },
    data: { publishedAt: new Date() },
  });
}

export async function getUnpublishedOutbox(db: DbClient, limit = 50) {
  return db.outbox.findMany({
    where: { publishedAt: null },
    orderBy: { createdAt: 'asc' },
    take: limit,
  });
}
