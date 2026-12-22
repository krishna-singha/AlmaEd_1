import { prisma } from '@/modules/platform/prisma';

export const dailyCap = () => Math.max(1, Number(process.env.AI_CLASS_DAILY_DOUBTS) || 30);

export async function doubtLimit(
  studentId: string,
  now = new Date(),
): Promise<'slow' | 'daily' | null> {
  const ago = (ms: number) => new Date(now.getTime() - ms);
  const [lastMinute, lastFive, today] = await Promise.all([
    prisma.aiClassTurn.count({ where: { studentId, createdAt: { gt: ago(60_000) } } }),
    prisma.aiClassTurn.count({ where: { studentId, createdAt: { gt: ago(5_000) } } }),
    prisma.aiClassTurn.count({ where: { studentId, createdAt: { gt: ago(24 * 3600_000) } } }),
  ]);
  if (today >= dailyCap()) return 'daily';
  if (lastFive > 0 || lastMinute >= 6) return 'slow';
  return null;
}
