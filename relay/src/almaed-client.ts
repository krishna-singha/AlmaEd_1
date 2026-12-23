import { createHmac } from 'node:crypto';
import type { RelayConfig } from './config.js';

export interface ClaimedJob {
  id: string;
  attempts: number;
  to?: string | null;
  recipientName?: string | null;
  text?: string | null;
  payload?: {
    targetJid?: string;
    deviceId?: string;
    text?: string;
  } | null;
}

export function signBody(body: string, secret: string): string {
  return createHmac('sha256', secret).update(body, 'utf8').digest('hex');
}

export async function postSigned<T>(
  cfg: RelayConfig,
  path: string,
  bodyObj: Record<string, unknown>,
): Promise<T> {
  const body = JSON.stringify(bodyObj);
  const res = await fetch(`${cfg.ALMAED_API_URL.replace(/\/$/, '')}${path}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-relay-signature': signBody(body, cfg.RELAY_SIGNING_SECRET),
    },
    body,
    signal: AbortSignal.timeout(cfg.REQUEST_TIMEOUT_MS),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Relay API ${path} failed (${res.status}): ${errText.slice(0, 180)}`);
  }
  return (await res.json()) as T;
}

export async function claimJobs(cfg: RelayConfig): Promise<ClaimedJob[]> {
  const { jobs } = await postSigned<{ jobs: ClaimedJob[] }>(cfg, '/api/relay/claim', {});
  return jobs;
}

export async function ackWithRetry(
  cfg: RelayConfig,
  payload: { id: string; ok: boolean; attempts: number; error?: string },
): Promise<void> {
  try {
    await postSigned(cfg, '/api/relay/ack', payload);
  } catch (err) {
    console.warn(`[relay] ack retry for ${payload.id}:`, err instanceof Error ? err.message : err);
    await new Promise((r) => setTimeout(r, 1000));
    await postSigned(cfg, '/api/relay/ack', payload);
  }
}

export async function forwardInbound(
  cfg: RelayConfig,
  body: { groupJid: string; waMessageId: string; senderRole: 'TEACHER' | 'STUDENT'; text: string },
): Promise<unknown> {
  return postSigned(cfg, '/api/relay/inbound', body);
}
