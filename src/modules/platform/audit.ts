import type { DbClient } from './prisma';

export async function recordAudit(
  db: DbClient,
  actorId: string | null,
  kind: string,
  text: string,
): Promise<void> {
  await db.auditLog.create({
    data: { actorId, kind, text },
  });
}
