import { loadRelayConfig } from './config.js';
import { startInboundServer } from './webhook-server.js';
import { pollOnce } from './worker.js';

async function main(): Promise<void> {
  const cfg = loadRelayConfig();
  let shuttingDown = false;
  const server = startInboundServer(cfg, () => shuttingDown);

  const shutdown = (signal: string) => {
    console.info(`[relay] received ${signal}, shutting down cleanly...`);
    shuttingDown = true;
    server?.close();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));

  console.info(
    `AlmaEd Relay started (poll=${cfg.POLL_INTERVAL_MS}ms, concurrency=${cfg.CONCURRENCY}, timeout=${cfg.REQUEST_TIMEOUT_MS}ms)`,
  );

  let consecutiveErrors = 0;
  while (!shuttingDown) {
    let nextDelay = cfg.POLL_INTERVAL_MS;
    try {
      const processed = await pollOnce(cfg, () => shuttingDown);
      consecutiveErrors = 0;
      if (processed >= 25) {
        nextDelay = 250;
      }
    } catch (err) {
      consecutiveErrors++;
      nextDelay = Math.min(60_000, cfg.POLL_INTERVAL_MS * Math.pow(2, Math.min(consecutiveErrors, 3)));
      console.error(`[relay] poll error (retry in ${nextDelay}ms):`, err instanceof Error ? err.message : err);
    }
    if (!shuttingDown) {
      await new Promise((r) => setTimeout(r, nextDelay));
    }
  }
}

void main();
