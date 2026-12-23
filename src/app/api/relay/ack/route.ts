import { NextResponse } from 'next/server';
import { z } from 'zod';
import { prisma } from '@/modules/platform/prisma';
import { requireEnvKey } from '@/modules/platform/env';
import { verifyHmacSha256 } from '@/shared/crypto';
import { markDeliveryFailed, markDeliverySent } from '@/modules/comms/delivery';
import { parseJsonSafe } from '@/shared/json';

const AckSchema = z.object({
  id: z.string().min(1),
  ok: z.boolean(),
  attempts: z.number().int().min(1),
  error: z.string().optional(),
});

export async function POST(request: Request) {
  const rawBody = await request.text();
  const sig = request.headers.get('x-relay-signature') ?? '';
  const secret = requireEnvKey('RELAY_SIGNING_SECRET');

  if (!verifyHmacSha256(rawBody, sig, secret)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const parsed = AckSchema.safeParse(parseJsonSafe(rawBody));
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid body' }, { status: 400 });
  }

  if (parsed.data.ok) {
    await markDeliverySent(prisma, parsed.data.id);
  } else {
    await markDeliveryFailed(
      prisma,
      parsed.data.id,
      parsed.data.attempts,
      parsed.data.error ?? 'Relay delivery failed',
    );
  }

  return NextResponse.json({ acknowledged: true });
}
