import { createHash } from 'node:crypto';
import { requireEnvKey } from '@/modules/platform/env';
import { signHmacSha256, verifyHmacSha256 } from '@/shared/crypto';

const TTL_MS = 60 * 60 * 1000; // 1 hour

function fingerprint(passwordHash: string | null): string {
  return createHash('sha256').update(passwordHash ?? 'none').digest('hex').slice(0, 12);
}

export function createPasswordResetToken(
  userId: string,
  passwordHash: string | null,
  ttlMs = TTL_MS,
): string {
  const secret = requireEnvKey('AUTH_SECRET');
  const exp = Date.now() + ttlMs;
  const fp = fingerprint(passwordHash);
  const payload = Buffer.from(JSON.stringify({ uid: userId, exp, fp }), 'utf8').toString('base64url');
  const sig = signHmacSha256(payload, secret);
  return `${payload}.${sig}`;
}

export function verifyPasswordResetToken(
  token: string,
  currentPasswordHash: string | null,
): { valid: true; userId: string } | { valid: false } {
  const [payload, sig] = token.split('.');
  if (!payload || !sig) return { valid: false };

  const secret = requireEnvKey('AUTH_SECRET');
  if (!verifyHmacSha256(payload, sig, secret)) return { valid: false };

  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      uid?: string;
      exp?: number;
      fp?: string;
    };
    if (!parsed.uid || !parsed.exp || parsed.exp < Date.now()) {
      return { valid: false };
    }
    // Automatically invalidates token once password has been changed.
    if (parsed.fp !== fingerprint(currentPasswordHash)) {
      return { valid: false };
    }
    return { valid: true, userId: parsed.uid };
  } catch {
    return { valid: false };
  }
}

export function extractResetUserId(token: string): string | null {
  const [payload] = token.split('.');
  if (!payload) return null;
  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as { uid?: string };
    return parsed.uid ?? null;
  } catch {
    return null;
  }
}
