import { createHash } from 'node:crypto';
import type { Prisma } from '@prisma/client';
import { prisma } from '@/modules/platform/prisma';
import { enqueueOutboxEvent } from '@/modules/platform/outbox';
import { requireEnvKey } from '@/modules/platform/env';
import { deleteResourceFile } from '@/modules/learning/resources';
import { sealToken, unsealToken } from '@/shared/crypto';
import { checkContactDetails } from '@/shared/redact';

const ENC_PREFIX = 'enc:v1:';

export interface DoubtReplyMeta {
  id: string;
  preview: string;
}

export interface DoubtMeta {
  isDoubt?: boolean;
  deleted?: boolean;
  deletedAt?: string;
  resolved?: boolean;
  pinned?: boolean;
  deliveredAt?: string;
  readAt?: string;
  storagePath?: string;
  replyTo?: DoubtReplyMeta;
}

export function parseDoubtMeta(raw: unknown): DoubtMeta {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  return raw as DoubtMeta;
}

export function doubtTopic(batchId: string, studentId: string): string {
  return `doubt:${batchId}:${studentId}`;
}

function getChatSealHexKey(): string {
  const configured = process.env.TOKEN_SEAL_KEY?.trim();
  if (configured && configured.length === 64) {
    return configured;
  }
  const secret = requireEnvKey('AUTH_SECRET');
  return createHash('sha256').update(`chat:${secret}`).digest('hex');
}

export function encryptChatBody(plaintext: string): string {
  return `${ENC_PREFIX}${sealToken(plaintext, getChatSealHexKey())}`;
}

export function decryptChatBody(stored: string | null): string | null {
  if (!stored) return null;
  if (!stored.startsWith(ENC_PREFIX)) return stored;
  try {
    return unsealToken(stored.slice(ENC_PREFIX.length), getChatSealHexKey());
  } catch {
    return '[Encrypted message]';
  }
}

function extractStoragePath(imageUrl: string | null, meta: DoubtMeta): string | null {
  if (meta.storagePath) return meta.storagePath;
  if (!imageUrl) return null;
  const match = imageUrl.match(/\/storage\/v1\/object\/(?:sign|public)\/resources\/([^?]+)/);
  return match?.[1] ? decodeURIComponent(match[1]) : null;
}

export async function sendDoubtMessage(input: {
  batchId: string;
  studentId: string;
  senderId: string;
  body?: string;
  imageUrl?: string;
  storagePath?: string;
  replyTo?: DoubtReplyMeta;
  isDoubt?: boolean;
}): Promise<{ id: string; body: string | null; meta: DoubtMeta }> {
  const body = input.body?.trim();
  if (!body && !input.imageUrl) {
    throw new Error('Message must include text or an image');
  }

  if (body) {
    const contact = checkContactDetails(body);
    if (contact.blocked) {
      throw new Error(`Sharing ${contact.reason} details is not allowed in doubt chat.`);
    }
  }

  const topic = doubtTopic(input.batchId, input.studentId);
  const meta: DoubtMeta = {
    ...(input.isDoubt ? { isDoubt: true } : {}),
    ...(input.storagePath ? { storagePath: input.storagePath } : {}),
    ...(input.replyTo ? { replyTo: input.replyTo } : {}),
  };

  return prisma.$transaction(async (tx) => {
    const batch = await tx.batch.findUnique({
      where: { id: input.batchId },
      select: {
        id: true,
        teacherId: true,
        coTeachers: { select: { teacherId: true } },
        students: { where: { studentId: input.studentId }, select: { studentId: true } },
      },
    });
    if (!batch || batch.students.length === 0) {
      throw new Error('Forbidden: student is not enrolled in this batch');
    }

    const isTeacher =
      batch.teacherId === input.senderId ||
      batch.coTeachers.some((ct) => ct.teacherId === input.senderId);
    const isStudent = input.senderId === input.studentId;
    if (!isTeacher && !isStudent) {
      throw new Error('Forbidden: sender is not a member of this doubt thread');
    }

    await tx.chatMember.upsert({
      where: { userId_topic: { userId: input.studentId, topic } },
      update: {},
      create: { userId: input.studentId, topic },
    });
    await tx.chatMember.upsert({
      where: { userId_topic: { userId: input.senderId, topic } },
      update: {},
      create: { userId: input.senderId, topic },
    });

    const msg = await tx.doubtMessage.create({
      data: {
        batchId: input.batchId,
        studentId: input.studentId,
        senderId: input.senderId,
        body: body ? encryptChatBody(body) : null,
        imageUrl: input.imageUrl ?? null,
        aiCheck: Object.keys(meta).length > 0 ? (meta as unknown as Prisma.InputJsonValue) : undefined,
      },
      select: { id: true },
    });

    await enqueueOutboxEvent(tx, 'doubt.created', {
      messageId: msg.id,
      batchId: input.batchId,
      studentId: input.studentId,
      senderId: input.senderId,
    });

    return { id: msg.id, body: body ?? null, meta };
  });
}

export const CHAT_DELETE_WINDOW_MS = 15 * 60 * 1000; // 15 minutes

export async function deleteDoubtMessage(input: {
  messageId: string;
  actorId: string;
}): Promise<{ id: string; meta: DoubtMeta }> {
  const existing = await prisma.doubtMessage.findUnique({
    where: { id: input.messageId },
    select: { id: true, senderId: true, createdAt: true, imageUrl: true, aiCheck: true },
  });
  if (!existing) throw new Error('Message not found');
  if (existing.senderId !== input.actorId) {
    throw new Error('Forbidden: you can only delete your own messages');
  }
  if (Date.now() - existing.createdAt.getTime() > CHAT_DELETE_WINDOW_MS) {
    throw new Error('Forbidden: messages can only be deleted within 15 minutes');
  }

  const prevMeta = parseDoubtMeta(existing.aiCheck);
  const storagePath = extractStoragePath(existing.imageUrl, prevMeta);
  if (storagePath) {
    await deleteResourceFile(storagePath);
  }

  const nextMeta: DoubtMeta = {
    deleted: true,
    deletedAt: new Date().toISOString(),
  };

  await prisma.doubtMessage.update({
    where: { id: existing.id },
    data: {
      body: null,
      imageUrl: null,
      aiCheck: nextMeta as unknown as Prisma.InputJsonValue,
    },
  });

  return { id: existing.id, meta: nextMeta };
}

export async function updateDoubtMessageMeta(input: {
  messageId: string;
  isDoubt?: boolean;
  resolved?: boolean;
  pinned?: boolean;
}): Promise<DoubtMeta> {
  const existing = await prisma.doubtMessage.findUnique({
    where: { id: input.messageId },
    select: { id: true, aiCheck: true },
  });
  if (!existing) throw new Error('Message not found');

  const prev = parseDoubtMeta(existing.aiCheck);
  if (prev.deleted) throw new Error('Cannot update a deleted message');

  const nextMeta: DoubtMeta = {
    ...prev,
    ...(input.isDoubt !== undefined ? { isDoubt: input.isDoubt } : {}),
    ...(input.resolved !== undefined ? { resolved: input.resolved } : {}),
    ...(input.pinned !== undefined ? { pinned: input.pinned } : {}),
  };

  await prisma.doubtMessage.update({
    where: { id: existing.id },
    data: { aiCheck: nextMeta as unknown as Prisma.InputJsonValue },
  });

  return nextMeta;
}

export async function markMessagesDelivered(
  pairs: ReadonlyArray<{ batchId: string; studentId: string }>,
  viewerId: string,
): Promise<void> {
  if (pairs.length === 0) return;
  const rows = await prisma.doubtMessage.findMany({
    where: {
      OR: pairs.map((p) => ({ batchId: p.batchId, studentId: p.studentId })),
      senderId: { not: viewerId },
    },
    orderBy: { createdAt: 'desc' },
    take: 60,
    select: { id: true, aiCheck: true },
  });

  const nowIso = new Date().toISOString();
  const toUpdate = rows.filter((r) => {
    const m = parseDoubtMeta(r.aiCheck);
    return !m.deleted && !m.deliveredAt;
  });

  await Promise.all(
    toUpdate.map((r) => {
      const m = parseDoubtMeta(r.aiCheck);
      return prisma.doubtMessage.update({
        where: { id: r.id },
        data: { aiCheck: { ...m, deliveredAt: nowIso } as unknown as Prisma.InputJsonValue },
      });
    }),
  );
}

export async function markThreadRead(
  batchId: string,
  studentId: string,
  viewerId: string,
): Promise<void> {
  const rows = await prisma.doubtMessage.findMany({
    where: {
      batchId,
      studentId,
      senderId: { not: viewerId },
    },
    orderBy: { createdAt: 'desc' },
    take: 80,
    select: { id: true, aiCheck: true },
  });

  const nowIso = new Date().toISOString();
  const toUpdate = rows.filter((r) => {
    const m = parseDoubtMeta(r.aiCheck);
    return !m.deleted && !m.readAt;
  });

  await Promise.all(
    toUpdate.map((r) => {
      const m = parseDoubtMeta(r.aiCheck);
      return prisma.doubtMessage.update({
        where: { id: r.id },
        data: {
          aiCheck: {
            ...m,
            deliveredAt: m.deliveredAt ?? nowIso,
            readAt: nowIso,
          } as unknown as Prisma.InputJsonValue,
        },
      });
    }),
  );
}
