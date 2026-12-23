import type { RelayConfig } from './config.js';

export function normalizeWhatsAppTarget(raw: string, defaultCountryCode: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.includes('@')) return trimmed;

  let digits = trimmed.replace(/\D/g, '');
  if (!digits) return null;
  if (digits.length === 11 && digits.startsWith('0')) {
    digits = digits.slice(1);
  }
  if (digits.length === 10) {
    digits = `${defaultCountryCode}${digits}`;
  }
  return `${digits}@s.whatsapp.net`;
}

export async function sendViaGowa(
  cfg: RelayConfig,
  targetJid: string,
  text: string,
  deviceId?: string,
): Promise<void> {
  const auth = Buffer.from(cfg.GOWA_BASIC_AUTH).toString('base64');
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Basic ${auth}`,
  };
  if (deviceId?.trim()) {
    headers['X-Device-Id'] = deviceId.trim();
  }

  const res = await fetch(`${cfg.GOWA_BASE_URL.replace(/\/$/, '')}/send/message`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ phone: targetJid, message: text }),
    signal: AbortSignal.timeout(cfg.REQUEST_TIMEOUT_MS),
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`GoWa send failed (${res.status}): ${errText.slice(0, 180)}`);
  }
}
