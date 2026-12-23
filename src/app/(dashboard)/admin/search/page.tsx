import { prisma } from '@/modules/platform/prisma';
import { PageHeader } from '@/components/ui/page-header';
import { AdminSearchClient } from './search-client';

export const dynamic = 'force-dynamic';

type SearchType = 'all' | 'people' | 'batches' | 'courses' | 'demos';

export default async function AdminSearchPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; type?: string }>;
}) {
  const { q = '', type = 'all' } = await searchParams;
  const query = q.trim();
  const activeType: SearchType = (
    ['all', 'people', 'batches', 'courses', 'demos'].includes(type) ? type : 'all'
  ) as SearchType;

  const [users, batches, courses, demos] = query
    ? await Promise.all([
        prisma.user.findMany({
          where: {
            deletedAt: null,
            OR: [
              { name: { contains: query, mode: 'insensitive' } },
              { email: { contains: query, mode: 'insensitive' } },
              { phone: { contains: query, mode: 'insensitive' } },
            ],
          },
          select: { id: true, name: true, email: true, phone: true, role: true, isActive: true },
          take: 25,
          orderBy: { name: 'asc' },
        }),
        prisma.batch.findMany({
          where: { name: { contains: query, mode: 'insensitive' } },
          select: {
            id: true,
            name: true,
            durationMinutes: true,
            archivedAt: true,
            teacher: { select: { name: true } },
          },
          take: 15,
          orderBy: { name: 'asc' },
        }),
        prisma.course.findMany({
          where: {
            OR: [
              { title: { contains: query, mode: 'insensitive' } },
              { description: { contains: query, mode: 'insensitive' } },
            ],
          },
          select: { id: true, title: true, description: true, published: true },
          take: 15,
          orderBy: { title: 'asc' },
        }),
        prisma.demoRequest.findMany({
          where: {
            OR: [
              { studentName: { contains: query, mode: 'insensitive' } },
              { phone: { contains: query, mode: 'insensitive' } },
              { email: { contains: query, mode: 'insensitive' } },
            ],
          },
          select: { id: true, studentName: true, phone: true, slot: true, status: true },
          take: 15,
          orderBy: { createdAt: 'desc' },
        }),
      ])
    : [[], [], [], []];

  return (
    <div className="space-y-6">
      <PageHeader
        title="Search"
        description="Instantly find students, teachers, guardians, batches, courses, and demo leads."
      />
      <AdminSearchClient
        initialQuery={query}
        initialType={activeType}
        initialResults={{ users, batches, courses, demos }}
      />
    </div>
  );
}
