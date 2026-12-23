import { ackWithRetry, claimJobs, type ClaimedJob } from './almaed-client.js';
import type { RelayConfig } from './config.js';
import { normalizeWhatsAppTarget, sendViaGowa } from './gowa-client.js';

async function processJob(cfg: RelayConfig, job: ClaimedJob): Promise<void> {
  const rawTarget = job.payload?.targetJid ?? job.to ?? '';
  const targetJid = normalizeWhatsAppTarget(rawTarget, cfg.DEFAULT_COUNTRY_CODE);
  const text = (job.payload?.text ?? job.text ?? '').trim();
  const deviceId = job.payload?.deviceId ?? cfg.GOWA_DEFAULT_DEVICE_ID;

  if (!targetJid || !text) {
    await ackWithRetry(cfg, {
      id: job.id,
      ok: false,
      attempts: job.attempts,
      error: !targetJid ? 'Missing recipient phone or WhatsApp JID' : 'Missing WhatsApp message text',
    });
    return;
  }

  try {
    await sendViaGowa(cfg, targetJid, text, deviceId);
    await ackWithRetry(cfg, {
      id: job.id,
      ok: true,
      attempts: job.attempts,
    });
    console.info(`[relay] sent ${job.id} -> ${targetJid}`);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`[relay] failed ${job.id} -> ${targetJid}:`, message);
    await ackWithRetry(cfg, {
      id: job.id,
      ok: false,
      attempts: job.attempts,
      error: message,
    });
  }
}

async function runWithConcurrency<T>(
  items: T[],
  concurrency: number,
  isShuttingDown: () => boolean,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  let index = 0;
  const runners = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (!isShuttingDown() && index < items.length) {
      const current = items[index++];
      if (current) await worker(current);
    }
  });
  await Promise.all(runners);
}

export async function pollOnce(cfg: RelayConfig, isShuttingDown: () => boolean): Promise<number> {
  const jobs = await claimJobs(cfg);
  if (jobs.length === 0) return 0;

  await runWithConcurrency(jobs, cfg.CONCURRENCY, isShuttingDown, (job) => processJob(cfg, job));
  return jobs.length;
}
