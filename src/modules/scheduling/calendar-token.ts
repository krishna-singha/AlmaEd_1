import { requireEnvKey } from '@/modules/platform/env';
import { signHmacSha256, verifyHmacSha256 } from '@/shared/crypto';

export function createCalendarFeedToken(userId: string): string {
  const secret = requireEnvKey('AUTH_SECRET');
  const payload = Buffer.from(JSON.stringify({ uid: userId, v: 1 }), 'utf8').toString('base64url');
  const sig = signHmacSha256(`cal:${payload}`, secret);
  return `${payload}.${sig}`;
}

export function verifyCalendarFeedToken(token: string): string | null {
  const [payload, sig] = token.split('.');
  if (!payload || !sig) return null;

  const secret = requireEnvKey('AUTH_SECRET');
  if (!verifyHmacSha256(`cal:${payload}`, sig, secret)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      uid?: string;
    };
    return parsed.uid ?? null;
  } catch {
    return null;
  }
}
