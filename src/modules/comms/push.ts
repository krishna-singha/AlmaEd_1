import webpush from 'web-push';
import { prisma } from '@/modules/platform/prisma';
import { getEnv, requireEnvKey } from '@/modules/platform/env';
import { unsealToken } from '@/shared/crypto';

function decryptPushField(val: string): string {
  const key = getEnv().TOKEN_SEAL_KEY;
  if (!key) return val;
  try {
    return unsealToken(val, key);
  } catch {
    return val;
  }
}

let configured = false;

function getVapidSubject(): string {
  const from = process.env.SUPPORT_EMAIL ?? process.env.EMAIL_FROM ?? '';
  const match = from.match(/([a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,})/i);
  if (match?.[1] && !match[1].endsWith('.local')) {
    return `mailto:${match[1]}`;
  }
  return 'mailto:hello@mail.krishnasingha.online';
}

function ensureVapid(): void {
  if (configured) return;
  webpush.setVapidDetails(
    getVapidSubject(),
    requireEnvKey('VAPID_PUBLIC_KEY'),
    requireEnvKey('VAPID_PRIVATE_KEY'),
  );
  configured = true;
}

export async function sendPushToUser(
  userId: string,
  payload: { title: string; body: string; url?: string },
): Promise<number> {
  ensureVapid();
  const subs = await prisma.pushSubscription.findMany({ where: { userId } });
  if (subs.length === 0) return 0;

  let sent = 0;
  for (const sub of subs) {
    try {
      await webpush.sendNotification(
        {
          endpoint: sub.endpoint,
          keys: {
            p256dh: decryptPushField(sub.p256dhEnc),
            auth: decryptPushField(sub.authEnc),
          },
        },
        JSON.stringify(payload),
      );
      sent++;
    } catch (err) {
      const e = err as { statusCode?: number; body?: string; message?: string };
      console.error('[push] sendNotification failed:', e.statusCode ?? '', e.body ?? e.message ?? err);
      if (e.statusCode === 404 || e.statusCode === 410) {
        await prisma.pushSubscription.delete({ where: { endpoint: sub.endpoint } }).catch(() => undefined);
      }
    }
  }
  return sent;
}
