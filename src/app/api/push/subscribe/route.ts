import { NextResponse } from 'next/server';
import { z } from 'zod';
import { auth } from '@/modules/identity/auth';
import { prisma } from '@/modules/platform/prisma';
import { getEnv } from '@/modules/platform/env';
import { sealToken } from '@/shared/crypto';
import { sendPushToUser } from '@/modules/comms/push';

const SubscribeSchema = z.object({
  endpoint: z.string().url(),
  keys: z.object({
    p256dh: z.string().min(1),
    auth: z.string().min(1),
  }),
});

export async function GET() {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const env = getEnv();
  const configured = Boolean(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY);
  const count = await prisma.pushSubscription.count({ where: { userId: session.user.id } });
  return NextResponse.json({
    configured,
    publicKey: configured ? env.VAPID_PUBLIC_KEY : null,
    count,
  });
}

export async function POST(req: Request) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'Invalid JSON' }, { status: 400 });
  }

  if (body && typeof body === 'object' && (body as { action?: string }).action === 'test') {
    try {
      const sent = await sendPushToUser(session.user.id, {
        title: 'AlmaEd Notifications Active',
        body: 'Browser push notifications are working on this device.',
        url: '/settings',
      });
      return NextResponse.json({ ok: true, sent });
    } catch (err) {
      return NextResponse.json(
        { ok: false, sent: 0, error: err instanceof Error ? err.message : 'Push failed' },
        { status: 500 },
      );
    }
  }

  const parsed = SubscribeSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid push subscription' }, { status: 400 });
  }

  const sealKey = getEnv().TOKEN_SEAL_KEY;
  const p256dhEnc = sealKey ? sealToken(parsed.data.keys.p256dh, sealKey) : parsed.data.keys.p256dh;
  const authEnc = sealKey ? sealToken(parsed.data.keys.auth, sealKey) : parsed.data.keys.auth;

  await prisma.pushSubscription.upsert({
    where: { endpoint: parsed.data.endpoint },
    update: {
      userId: session.user.id,
      p256dhEnc,
      authEnc,
    },
    create: {
      endpoint: parsed.data.endpoint,
      userId: session.user.id,
      p256dhEnc,
      authEnc,
    },
  });

  const count = await prisma.pushSubscription.count({ where: { userId: session.user.id } });
  return NextResponse.json({ ok: true, count });
}

export async function DELETE(req: Request) {
  const session = await auth();
  if (!session?.user?.id) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  let endpoint: string | null = null;
  try {
    const body = (await req.json()) as { endpoint?: string };
    endpoint = body?.endpoint ?? null;
  } catch {
    endpoint = null;
  }

  if (endpoint) {
    await prisma.pushSubscription.deleteMany({
      where: { endpoint, userId: session.user.id },
    });
  } else {
    await prisma.pushSubscription.deleteMany({
      where: { userId: session.user.id },
    });
  }

  const count = await prisma.pushSubscription.count({ where: { userId: session.user.id } });
  return NextResponse.json({ ok: true, count });
}
