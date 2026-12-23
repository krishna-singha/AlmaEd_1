import { NextResponse } from 'next/server';
import { Role } from '@prisma/client';
import { auth } from '@/modules/identity/auth';
import { prisma } from '@/modules/platform/prisma';
import {
  decryptChatBody,
  markMessagesDelivered,
  parseDoubtMeta,
  type DoubtMeta,
} from '@/modules/comms/doubt';

export const dynamic = 'force-dynamic';

export type TickStatus = 'sent' | 'delivered' | 'read';

export interface ChatThreadItem {
  batchId: string;
  batchName: string;
  studentId: string;
  peerId: string;
  peerName: string;
  peerRole: 'TEACHER' | 'STUDENT';
  lastMessage: string | null;
  lastAt: string | null;
  lastSenderId: string | null;
  lastTick: TickStatus | null;
  unreadCount: number;
}

function tickOf(meta: DoubtMeta): TickStatus {
  if (meta.readAt) return 'read';
  if (meta.deliveredAt) return 'delivered';
  return 'sent';
}

export async function GET() {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { id: userId, role } = session.user;

  if (role === Role.TEACHER) {
    const batches = await prisma.batch.findMany({
      where: {
        archivedAt: null,
        OR: [{ teacherId: userId }, { coTeachers: { some: { teacherId: userId } } }],
      },
      include: {
        students: {
          include: { student: { select: { id: true, name: true, isActive: true, deletedAt: true } } },
        },
        doubtMessages: {
          orderBy: { createdAt: 'desc' },
          take: 80,
          select: { studentId: true, senderId: true, body: true, imageUrl: true, aiCheck: true, createdAt: true },
        },
      },
      orderBy: { name: 'asc' },
    });

    const pairs: Array<{ batchId: string; studentId: string }> = [];
    const threads: ChatThreadItem[] = [];
    let hasUndelivered = false;

    for (const b of batches) {
      const latestByStudent = new Map<
        string,
        { senderId: string; body: string | null; imageUrl: string | null; aiCheck: unknown; createdAt: Date }
      >();
      const unreadByStudent = new Map<string, number>();

      for (const m of b.doubtMessages) {
        if (!latestByStudent.has(m.studentId)) {
          latestByStudent.set(m.studentId, m);
        }
        const meta = parseDoubtMeta(m.aiCheck);
        if (m.senderId !== userId && !meta.deleted) {
          if (!meta.readAt) {
            unreadByStudent.set(m.studentId, (unreadByStudent.get(m.studentId) ?? 0) + 1);
          }
          if (!meta.deliveredAt) hasUndelivered = true;
        }
      }

      for (const s of b.students) {
        if (!s.student.isActive || s.student.deletedAt) continue;
        pairs.push({ batchId: b.id, studentId: s.student.id });
        const last = latestByStudent.get(s.student.id);
        const lastMeta = last ? parseDoubtMeta(last.aiCheck) : null;
        threads.push({
          batchId: b.id,
          batchName: b.name,
          studentId: s.student.id,
          peerId: s.student.id,
          peerName: s.student.name,
          peerRole: 'STUDENT',
          lastMessage: last
            ? lastMeta?.deleted
              ? 'Message deleted'
              : (decryptChatBody(last.body) ?? (last.imageUrl ? 'Sent an attachment' : null))
            : null,
          lastAt: last ? last.createdAt.toISOString() : null,
          lastSenderId: last?.senderId ?? null,
          lastTick: last && lastMeta && !lastMeta.deleted ? tickOf(lastMeta) : null,
          unreadCount: unreadByStudent.get(s.student.id) ?? 0,
        });
      }
    }

    if (hasUndelivered) {
      void markMessagesDelivered(pairs, userId);
    }

    threads.sort((a, b) => (b.lastAt ?? '').localeCompare(a.lastAt ?? '') || a.peerName.localeCompare(b.peerName));
    return NextResponse.json({ threads });
  }

  if (role === Role.STUDENT) {
    const memberships = await prisma.batchStudent.findMany({
      where: {
        studentId: userId,
        batch: { archivedAt: null },
      },
      include: {
        batch: {
          include: {
            teacher: { select: { id: true, name: true } },
            doubtMessages: {
              where: { studentId: userId },
              orderBy: { createdAt: 'desc' },
              take: 40,
              select: { senderId: true, body: true, imageUrl: true, aiCheck: true, createdAt: true },
            },
          },
        },
      },
    });

    const hasUndelivered = memberships.some((m) =>
      m.batch.doubtMessages.some((msg) => {
        const meta = parseDoubtMeta(msg.aiCheck);
        return msg.senderId !== userId && !meta.deleted && !meta.deliveredAt;
      }),
    );
    if (hasUndelivered) {
      const pairs = memberships.map((m) => ({ batchId: m.batch.id, studentId: userId }));
      void markMessagesDelivered(pairs, userId);
    }

    const threads: ChatThreadItem[] = memberships.map((m) => {
      const last = m.batch.doubtMessages[0];
      const lastMeta = last ? parseDoubtMeta(last.aiCheck) : null;
      const unreadCount = m.batch.doubtMessages.filter((msg) => {
        const meta = parseDoubtMeta(msg.aiCheck);
        return msg.senderId !== userId && !meta.deleted && !meta.readAt;
      }).length;

      return {
        batchId: m.batch.id,
        batchName: m.batch.name,
        studentId: userId,
        peerId: m.batch.teacher.id,
        peerName: m.batch.teacher.name,
        peerRole: 'TEACHER',
        lastMessage: last
          ? lastMeta?.deleted
            ? 'Message deleted'
            : (decryptChatBody(last.body) ?? (last.imageUrl ? 'Sent an attachment' : null))
          : null,
        lastAt: last ? last.createdAt.toISOString() : null,
        lastSenderId: last?.senderId ?? null,
        lastTick: last && lastMeta && !lastMeta.deleted ? tickOf(lastMeta) : null,
        unreadCount,
      };
    });

    threads.sort((a, b) => (b.lastAt ?? '').localeCompare(a.lastAt ?? '') || a.peerName.localeCompare(b.peerName));
    return NextResponse.json({ threads });
  }

  return NextResponse.json({ threads: [] });
}
