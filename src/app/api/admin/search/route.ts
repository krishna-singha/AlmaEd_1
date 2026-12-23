import { NextResponse } from 'next/server';
import { Role } from '@prisma/client';
import { auth } from '@/modules/identity/auth';
import { prisma } from '@/modules/platform/prisma';

export const dynamic = 'force-dynamic';

export async function GET(req: Request) {
  const session = await auth();
  if (!session?.user?.id || session.user.role !== Role.ADMIN) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const { searchParams } = new URL(req.url);
  const query = (searchParams.get('q') ?? '').trim();

  if (!query) {
    return NextResponse.json({ users: [], batches: [], courses: [], demos: [] });
  }

  const [users, batches, courses, demos] = await Promise.all([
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
  ]);

  return NextResponse.json({ users, batches, courses, demos });
}
