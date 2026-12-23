import { NextResponse } from 'next/server';
import { Role } from '@prisma/client';
import { z } from 'zod';
import { auth } from '@/modules/identity/auth';
import { prisma } from '@/modules/platform/prisma';
import {
  decryptChatBody,
  deleteDoubtMessage,
  markThreadRead,
  parseDoubtMeta,
  sendDoubtMessage,
  updateDoubtMessageMeta,
  type DoubtMeta,
  type DoubtReplyMeta,
} from '@/modules/comms/doubt';
import { uploadResourceFile } from '@/modules/learning/resources';
import {
  broadcastRealtimeEvents,
  isSupabaseRealtimeConfigured,
} from '@/modules/comms/realtime';

async function notifyThreadRealtime(batchId: string, studentId: string, actorId: string) {
  if (!isSupabaseRealtimeConfigured()) return;
  const batch = await prisma.batch.findUnique({
    where: { id: batchId },
    select: { teacherId: true, coTeachers: { select: { teacherId: true } } },
  });
  const recipients = new Set<string>([studentId]);
  if (batch) {
    recipients.add(batch.teacherId);
    for (const ct of batch.coTeachers) recipients.add(ct.teacherId);
  }
  recipients.delete(actorId);

  const events = [
    { topic: `chat:${batchId}:${studentId}`, event: 'refresh', payload: { actorId } },
    ...[...recipients].map((uid) => ({
      topic: `chat-user:${uid}`,
      event: 'refresh',
      payload: { batchId, studentId, actorId },
    })),
  ];
  await broadcastRealtimeEvents(events);
}

export const dynamic = 'force-dynamic';

const MAX_FILE_BYTES = 5 * 1024 * 1024; // 5 MB

function sanitizeMeta(meta: DoubtMeta) {
  return {
    isDoubt: Boolean(meta.isDoubt),
    deleted: Boolean(meta.deleted),
    resolved: Boolean(meta.resolved),
    pinned: Boolean(meta.pinned),
    deliveredAt: meta.deliveredAt ?? null,
    readAt: meta.readAt ?? null,
    replyTo: meta.replyTo ?? null,
  };
}

async function canAccessThread(userId: string, role: Role, batchId: string, studentId: string): Promise<boolean> {
  if (role === Role.STUDENT) {
    if (userId !== studentId) return false;
    const m = await prisma.batchStudent.findUnique({
      where: { batchId_studentId: { batchId, studentId } },
      select: { studentId: true },
    });
    return m !== null;
  }

  if (role === Role.TEACHER) {
    const b = await prisma.batch.findFirst({
      where: {
        id: batchId,
        archivedAt: null,
        OR: [{ teacherId: userId }, { coTeachers: { some: { teacherId: userId } } }],
        students: { some: { studentId } },
      },
      select: { id: true },
    });
    return b !== null;
  }

  return false;
}

export async function GET(req: Request) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const batchId = searchParams.get('batchId') ?? '';
  const studentId = searchParams.get('studentId') ?? '';
  if (!batchId || !studentId) {
    return NextResponse.json({ error: 'Missing batchId or studentId' }, { status: 400 });
  }

  const allowed = await canAccessThread(session.user.id, session.user.role, batchId, studentId);
  if (!allowed) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  await markThreadRead(batchId, studentId, session.user.id);

  const rows = await prisma.doubtMessage.findMany({
    where: { batchId, studentId },
    orderBy: { createdAt: 'asc' },
    take: 80,
    select: {
      id: true,
      senderId: true,
      body: true,
      imageUrl: true,
      aiCheck: true,
      createdAt: true,
    },
  });

  return NextResponse.json({
    messages: rows.map((r) => {
      const meta = parseDoubtMeta(r.aiCheck);
      return {
        id: r.id,
        senderId: r.senderId,
        body: meta.deleted ? null : decryptChatBody(r.body),
        imageUrl: meta.deleted ? null : r.imageUrl,
        createdAt: r.createdAt.toISOString(),
        meta: sanitizeMeta(meta),
      };
    }),
  });
}

const ReplySchema = z.object({
  id: z.string().min(1),
  preview: z.string().max(120),
});

const PostJsonSchema = z.object({
  batchId: z.string().min(1),
  studentId: z.string().min(1),
  body: z.string().trim().max(2000).optional(),
  replyTo: ReplySchema.optional(),
  isDoubt: z.boolean().optional(),
});

export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const contentType = req.headers.get('content-type') ?? '';
  let batchId = '';
  let studentId = '';
  let bodyText: string | undefined;
  let replyTo: DoubtReplyMeta | undefined;
  let isDoubt = false;
  let file: File | null = null;

  if (contentType.includes('multipart/form-data')) {
    const fd = await req.formData();
    batchId = String(fd.get('batchId') ?? '');
    studentId = String(fd.get('studentId') ?? '');
    const rawBody = String(fd.get('body') ?? '').trim();
    bodyText = rawBody || undefined;
    isDoubt = fd.get('isDoubt') === '1' || fd.get('isDoubt') === 'true';
    const rawReply = String(fd.get('replyTo') ?? '').trim();
    if (rawReply) {
      try {
        const parsedReply = ReplySchema.safeParse(JSON.parse(rawReply));
        if (parsedReply.success) replyTo = parsedReply.data;
      } catch {
        // Ignore malformed reply metadata
      }
    }
    const rawFile = fd.get('file');
    if (rawFile instanceof File && rawFile.size > 0) {
      file = rawFile;
    }
  } else {
    const json = await req.json().catch(() => null);
    const parsed = PostJsonSchema.safeParse(json);
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid message payload' }, { status: 400 });
    }
    batchId = parsed.data.batchId;
    studentId = parsed.data.studentId;
    bodyText = parsed.data.body?.trim() || undefined;
    replyTo = parsed.data.replyTo;
    isDoubt = Boolean(parsed.data.isDoubt);
  }

  if (!batchId || !studentId || (!bodyText && !file)) {
    return NextResponse.json({ error: 'Message text or attachment is required' }, { status: 400 });
  }

  const allowed = await canAccessThread(session.user.id, session.user.role, batchId, studentId);
  if (!allowed) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  let imageUrl: string | undefined;
  let storagePath: string | undefined;
  if (file) {
    if (file.size > MAX_FILE_BYTES) {
      return NextResponse.json({ error: 'Attachment must be 5 MB or smaller' }, { status: 400 });
    }
    const isAllowedType = file.type.startsWith('image/') || file.type === 'application/pdf';
    if (!isAllowedType) {
      return NextResponse.json({ error: 'Only images and PDF files are supported' }, { status: 400 });
    }
    try {
      const safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
      storagePath = `chat/${batchId}/${studentId}/${Date.now()}-${safeName}`;
      imageUrl = await uploadResourceFile(storagePath, file);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Attachment upload failed';
      return NextResponse.json({ error: msg }, { status: 500 });
    }
  }

  try {
    const saved = await sendDoubtMessage({
      batchId,
      studentId,
      senderId: session.user.id,
      body: bodyText,
      imageUrl,
      storagePath,
      replyTo,
      isDoubt: session.user.role === Role.STUDENT ? isDoubt : false,
    });

    void notifyThreadRealtime(batchId, studentId, session.user.id);

    return NextResponse.json({
      message: {
        id: saved.id,
        senderId: session.user.id,
        body: saved.body,
        imageUrl: imageUrl ?? null,
        createdAt: new Date().toISOString(),
        meta: sanitizeMeta(saved.meta),
      },
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to send message';
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}

const PatchSchema = z.object({
  id: z.string().min(1),
  isDoubt: z.boolean().optional(),
  resolved: z.boolean().optional(),
  pinned: z.boolean().optional(),
});

export async function PATCH(req: Request) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const json = await req.json().catch(() => null);
  const parsed = PatchSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid update payload' }, { status: 400 });
  }

  const msg = await prisma.doubtMessage.findUnique({
    where: { id: parsed.data.id },
    select: { batchId: true, studentId: true, senderId: true, aiCheck: true },
  });
  if (!msg) {
    return NextResponse.json({ error: 'Message not found' }, { status: 404 });
  }

  const allowed = await canAccessThread(session.user.id, session.user.role, msg.batchId, msg.studentId);
  if (!allowed) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const prevMeta = parseDoubtMeta(msg.aiCheck);

  if (parsed.data.isDoubt !== undefined) {
    if (session.user.role !== Role.STUDENT || msg.senderId !== session.user.id) {
      return NextResponse.json(
        { error: 'Only the student who sent the message can mark it as a doubt' },
        { status: 403 },
      );
    }
    if (!parsed.data.isDoubt) {
      return NextResponse.json(
        { error: 'Doubts cannot be unmarked once marked' },
        { status: 400 },
      );
    }
  }

  if (parsed.data.resolved !== undefined) {
    if (!prevMeta.isDoubt) {
      return NextResponse.json(
        { error: 'Only marked doubts can be resolved or reopened' },
        { status: 400 },
      );
    }
    if (parsed.data.resolved && session.user.role !== Role.TEACHER) {
      return NextResponse.json(
        { error: 'Only a teacher can mark a doubt as resolved' },
        { status: 403 },
      );
    }
    if (!parsed.data.resolved && session.user.role !== Role.STUDENT) {
      return NextResponse.json(
        { error: 'Only the student can reopen a resolved doubt' },
        { status: 403 },
      );
    }
  }

  try {
    const updated = await updateDoubtMessageMeta({
      messageId: parsed.data.id,
      isDoubt: parsed.data.isDoubt,
      resolved: parsed.data.resolved,
      pinned: parsed.data.pinned,
    });
    void notifyThreadRealtime(msg.batchId, msg.studentId, session.user.id);
    return NextResponse.json({ meta: sanitizeMeta(updated) });
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Update failed';
    return NextResponse.json({ error: errMsg }, { status: 400 });
  }
}

export async function DELETE(req: Request) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { searchParams } = new URL(req.url);
  const id = searchParams.get('id') ?? '';
  if (!id) {
    return NextResponse.json({ error: 'Missing message id' }, { status: 400 });
  }

  try {
    const existing = await prisma.doubtMessage.findUnique({
      where: { id },
      select: { batchId: true, studentId: true },
    });
    const res = await deleteDoubtMessage({ messageId: id, actorId: session.user.id });
    if (existing) {
      void notifyThreadRealtime(existing.batchId, existing.studentId, session.user.id);
    }
    return NextResponse.json({ id: res.id, meta: sanitizeMeta(res.meta) });
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : 'Delete failed';
    const status = errMsg.startsWith('Forbidden') ? 403 : 400;
    return NextResponse.json({ error: errMsg }, { status });
  }
}
