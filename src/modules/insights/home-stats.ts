import { unstable_cache } from 'next/cache';
import { prisma } from '@/modules/platform/prisma';

export interface HomeStat {
  value: number;
  decimals?: number;
  suffix?: string;
  label: string;
}

const loadHomeStats = unstable_cache(
  async (): Promise<HomeStat[]> => {
    const ended = new Date(Date.now() - 60 * 60_000);
    const [students, classes, rating] = await Promise.all([
      prisma.user.count({ where: { role: 'STUDENT', batchMemberships: { some: {} } } }),
      prisma.class.count({ where: { scheduledAt: { lt: ended }, status: { in: ['SCHEDULED', 'COMPLETED'] } } }),
      prisma.classFeedback.aggregate({ _avg: { stars: true }, _count: { _all: true } }),
    ]);

    const stats: HomeStat[] = [];
    if (students >= 10) stats.push({ value: students, label: 'Students taught' });
    if (classes >= 50) stats.push({ value: classes, label: 'Live classes held' });
    if (rating._count._all >= 10 && rating._avg.stars !== null && rating._avg.stars >= 4) {
      stats.push({
        value: Math.floor(rating._avg.stars * 10) / 10,
        decimals: 1,
        suffix: '★',
        label: `Average class rating, from ${rating._count._all} student ratings`,
      });
    }
    return stats;
  },
  ['home-stats'],
  { revalidate: 86400 },
);

export async function getHomeStats(): Promise<HomeStat[]> {
  try {
    return await loadHomeStats();
  } catch {
    return [];
  }
}
