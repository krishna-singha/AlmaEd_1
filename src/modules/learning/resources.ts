import type { ResourceType } from '@prisma/client';
import { prisma } from '@/modules/platform/prisma';
import { deleteObject, uploadObject } from '@/modules/platform/storage';

export async function uploadResourceFile(path: string, file: File): Promise<string> {
  const bytes = Buffer.from(await file.arrayBuffer());
  return uploadObject(path, bytes, file.type || 'application/octet-stream');
}

export async function deleteResourceFile(path: string): Promise<void> {
  await deleteObject(path);
}

export async function createBatchResource(input: {
  batchId: string;
  uploadedById: string;
  type: ResourceType;
  title: string;
  fileUrl: string;
  dueAt?: Date;
}) {
  return prisma.resource.create({
    data: {
      batchId: input.batchId,
      uploadedById: input.uploadedById,
      type: input.type,
      title: input.title.trim(),
      fileUrl: input.fileUrl,
      dueAt: input.dueAt ?? null,
    },
    select: { id: true, title: true },
  });
}

export async function submitHomework(input: {
  resourceId: string;
  studentId: string;
  answer?: string;
  fileUrl?: string;
}) {
  return prisma.homeworkSubmission.upsert({
    where: {
      resourceId_studentId: { resourceId: input.resourceId, studentId: input.studentId },
    },
    create: {
      resourceId: input.resourceId,
      studentId: input.studentId,
      answer: input.answer?.trim() ?? null,
      fileUrl: input.fileUrl ?? null,
    },
    update: {
      answer: input.answer?.trim() ?? null,
      ...(input.fileUrl ? { fileUrl: input.fileUrl } : {}),
      submittedAt: new Date(),
    },
    select: { id: true },
  });
}
