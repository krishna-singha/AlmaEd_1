import { prisma } from '@/modules/platform/prisma';

/**
 * DPDP retention job: nulls out raw transcript text, revision source text,
 * and expired AI Class free-text turns/attempts past their retention window.
 */
export async function purgeExpiredTranscriptText(now = new Date()): Promise<number> {
  const expiredClasses = await prisma.classTranscript.findMany({
    where: {
      rawText: { not: null },
      expiresAt: { lte: now },
    },
    select: { classId: true },
  });

  const classIds = expiredClasses.map((c) => c.classId);

  const [transcriptRes] = await Promise.all([
    prisma.classTranscript.updateMany({
      where: {
        rawText: { not: null },
        expiresAt: { lte: now },
      },
      data: { rawText: null },
    }),
    classIds.length > 0
      ? prisma.revisionCards.updateMany({
          where: { classId: { in: classIds }, fromText: { not: null } },
          data: { fromText: null },
        })
      : Promise.resolve({ count: 0 }),
    prisma.aiClassTurn.deleteMany({
      where: { expiresAt: { lte: now } },
    }),
    prisma.aiClassAttempt.deleteMany({
      where: { expiresAt: { lte: now } },
    }),
  ]);

  return transcriptRes.count;
}
