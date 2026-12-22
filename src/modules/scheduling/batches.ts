import { CoTeacherRole, Role } from '@prisma/client';
import { prisma } from '@/modules/platform/prisma';
import { recordAudit } from '@/modules/platform/audit';
import { doubtTopic } from '@/modules/comms/doubt';

export async function createBatch(input: {
  name: string;
  teacherId: string;
  studentIds: string[];
  durationMinutes?: number;
  scheduleNote?: string;
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const batch = await tx.batch.create({
      data: {
        name: input.name.trim(),
        teacherId: input.teacherId,
        durationMinutes: input.durationMinutes ?? 60,
        scheduleNote: input.scheduleNote?.trim() ?? null,
        students: {
          create: input.studentIds.map((studentId) => ({ studentId })),
        },
      },
      select: { id: true, name: true },
    });

    const chatRows = input.studentIds.flatMap((studentId) => {
      const topic = doubtTopic(batch.id, studentId);
      return [
        { userId: input.teacherId, topic },
        { userId: studentId, topic },
      ];
    });
    if (chatRows.length > 0) {
      await tx.chatMember.createMany({ data: chatRows, skipDuplicates: true });
    }

    await recordAudit(tx, input.actorId, 'batch', `Created batch "${batch.name}"`);
    return batch;
  });
}

export async function addBatchStudent(input: {
  batchId: string;
  studentId: string;
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const batch = await tx.batch.findUnique({
      where: { id: input.batchId },
      select: {
        id: true,
        teacherId: true,
        coTeachers: { select: { teacherId: true } },
      },
    });
    if (!batch) throw new Error('Batch not found');

    await tx.batchStudent.upsert({
      where: { batchId_studentId: { batchId: input.batchId, studentId: input.studentId } },
      update: {},
      create: { batchId: input.batchId, studentId: input.studentId },
    });

    const topic = doubtTopic(batch.id, input.studentId);
    const memberIds = [input.studentId, batch.teacherId, ...batch.coTeachers.map((c) => c.teacherId)];
    await tx.chatMember.createMany({
      data: memberIds.map((userId) => ({ userId, topic })),
      skipDuplicates: true,
    });

    await recordAudit(
      tx,
      input.actorId,
      'BATCH_STUDENT_ADDED',
      `Added student ${input.studentId} to batch ${input.batchId}`,
    );
  });
}

export async function removeBatchStudent(input: {
  batchId: string;
  studentId: string;
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    await tx.batchStudent.deleteMany({
      where: { batchId: input.batchId, studentId: input.studentId },
    });
    await tx.chatMember.deleteMany({
      where: { topic: doubtTopic(input.batchId, input.studentId) },
    });
    await recordAudit(
      tx,
      input.actorId,
      'BATCH_STUDENT_REMOVED',
      `Removed student ${input.studentId} from batch ${input.batchId}`,
    );
  });
}

export async function addBatchCoTeacher(input: {
  batchId: string;
  teacherId: string;
  role?: CoTeacherRole;
  note?: string | null;
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    const [batch, teacher] = await Promise.all([
      tx.batch.findUnique({
        where: { id: input.batchId },
        select: {
          id: true,
          teacherId: true,
          students: { select: { studentId: true } },
        },
      }),
      tx.user.findFirst({
        where: { id: input.teacherId, role: Role.TEACHER, isActive: true, deletedAt: null },
        select: { id: true, name: true },
      }),
    ]);

    if (!batch) throw new Error('Batch not found');
    if (!teacher) throw new Error('Active teacher not found');
    if (batch.teacherId === input.teacherId) {
      throw new Error('Primary teacher is already assigned to this batch');
    }

    const role = input.role ?? CoTeacherRole.CO_TEACHER;
    const note = input.note?.trim() || null;

    await tx.batchCoTeacher.upsert({
      where: { batchId_teacherId: { batchId: input.batchId, teacherId: input.teacherId } },
      update: { role, note, addedById: input.actorId },
      create: {
        batchId: input.batchId,
        teacherId: input.teacherId,
        role,
        note,
        addedById: input.actorId,
      },
    });

    if (batch.students.length > 0) {
      await tx.chatMember.createMany({
        data: batch.students.map((s) => ({
          userId: input.teacherId,
          topic: doubtTopic(batch.id, s.studentId),
        })),
        skipDuplicates: true,
      });
    }

    await recordAudit(
      tx,
      input.actorId,
      'CO_TEACHER_ADDED',
      `Assigned ${teacher.name} as ${role} on batch ${input.batchId}`,
    );
  });
}

export async function removeBatchCoTeacher(input: {
  batchId: string;
  teacherId: string;
  actorId: string;
}) {
  return prisma.$transaction(async (tx) => {
    await tx.batchCoTeacher.deleteMany({
      where: { batchId: input.batchId, teacherId: input.teacherId },
    });

    const batch = await tx.batch.findUnique({
      where: { id: input.batchId },
      select: { teacherId: true },
    });

    if (batch && batch.teacherId !== input.teacherId) {
      await tx.chatMember.deleteMany({
        where: {
          userId: input.teacherId,
          topic: { startsWith: `doubt:${input.batchId}:` },
        },
      });
    }

    await recordAudit(
      tx,
      input.actorId,
      'CO_TEACHER_REMOVED',
      `Removed co-teacher ${input.teacherId} from batch ${input.batchId}`,
    );
  });
}

export async function listBatchesForUser(userId: string, role: Role) {
  if (role === 'ADMIN') {
    return prisma.batch.findMany({
      where: { archivedAt: null },
      include: { teacher: { select: { id: true, name: true } }, _count: { select: { students: true } } },
      orderBy: { createdAt: 'desc' },
    });
  }

  if (role === 'TEACHER') {
    return prisma.batch.findMany({
      where: {
        archivedAt: null,
        OR: [{ teacherId: userId }, { coTeachers: { some: { teacherId: userId } } }],
      },
      include: { teacher: { select: { id: true, name: true } }, _count: { select: { students: true } } },
      orderBy: { createdAt: 'desc' },
    });
  }

  return prisma.batch.findMany({
    where: {
      archivedAt: null,
      students: { some: { studentId: userId } },
    },
    include: { teacher: { select: { id: true, name: true } }, _count: { select: { students: true } } },
    orderBy: { createdAt: 'desc' },
  });
}
