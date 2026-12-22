import { createHmac } from 'node:crypto';
import { requireEnvKey } from '@/modules/platform/env';

function base64Url(input: Buffer | string): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

export function isSupabaseRealtimeConfigured(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() &&
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim(),
  );
}

/**
 * Mints a short-lived HS256 JWT compatible with Supabase Realtime RLS (`auth.jwt() ->> 'sub'`).
 */
export function mintSupabaseRealtimeToken(userId: string, ttlSeconds = 300): string {
  const secret = requireEnvKey('SUPABASE_JWT_SECRET');
  const now = Math.floor(Date.now() / 1000);
  const header = base64Url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const payload = base64Url(
    JSON.stringify({
      sub: userId,
      role: 'authenticated',
      iat: now,
      exp: now + ttlSeconds,
    }),
  );
  const sig = createHmac('sha256', secret).update(`${header}.${payload}`).digest();
  return `${header}.${payload}.${base64Url(sig)}`;
}

/**
 * Sends a lightweight Realtime Broadcast ping via Supabase's HTTP Broadcast API.
 * No-ops cleanly when Supabase Realtime env vars are not configured.
 */
export async function broadcastRealtimeEvents(
  messages: Array<{ topic: string; event: string; payload?: Record<string, unknown> }>,
): Promise<void> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim().replace(/\/$/, '');
  const key =
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();
  if (!url || !key || messages.length === 0) return;

  try {
    const headers: Record<string, string> = {
      apikey: key,
      'Content-Type': 'application/json',
    };
    if (key.startsWith('eyJ')) {
      headers.Authorization = `Bearer ${key}`;
    }

    await fetch(`${url}/realtime/v1/api/broadcast`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        messages: messages.map((m) => ({
          topic: m.topic,
          event: m.event,
          payload: m.payload ?? {},
        })),
      }),
      cache: 'no-store',
    });
  } catch {
    // Non-fatal: clients still have visibility-aware fallback.
  }
}
