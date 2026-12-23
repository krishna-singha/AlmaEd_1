import { NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/modules/platform/prisma';
import { requireEnvKey } from '@/modules/platform/env';
import { verifyHmacSha256 } from '@/shared/crypto';
import { redactPii } from '@/shared/redact';
import { parseJsonSafe } from '@/shared/json';

const InboundSchema = z.object({
  groupJid: z.string().min(1),
  waMessageId: z.string().min(1),
  senderRole: z.enum(['TEACHER', 'STUDENT']),
  text: z.string().min(1),
});

export async function POST(request: Request) {
  const rawBody = await request.text();
  const sig = request.headers.get('x-relay-signature') ?? '';
  const secret = requireEnvKey('RELAY_SIGNING_SECRET');

  if (!verifyHmacSha256(rawBody, sig, secret)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const parsed = InboundSchema.safeParse(parseJsonSafe(rawBody));
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid payload' }, { status: 400 });
  }

  const { groupJid, waMessageId, senderRole, text } = parsed.data;
  const conv = await prisma.waConversation.findFirst({
    where: senderRole === 'TEACHER' ? { teacherGroupJid: groupJid } : { studentGroupJid: groupJid },
    select: { teacherId: true, studentId: true },
  });
  if (!conv) {
    return NextResponse.json({ error: 'Unknown conversation' }, { status: 404 });
  }

  const clean = redactPii(text);
  const flagged = clean !== text;

  await prisma.waMessage.createMany({
    data: [
      {
        teacherId: conv.teacherId,
        studentId: conv.studentId,
        direction: senderRole === 'TEACHER' ? 'TEACHER_TO_STUDENT' : 'STUDENT_TO_TEACHER',
        waMessageId,
        content: clean,
        status: flagged ? 'FLAGGED' : 'RELAYED',
      },
    ],
    skipDuplicates: true,
  });

  return NextResponse.json({ ok: true, flagged, redactedText: clean });
}
