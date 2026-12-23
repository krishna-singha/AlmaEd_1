import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import { forwardInbound } from './almaed-client.js';
import type { RelayConfig } from './config.js';

export function startInboundServer(
  cfg: RelayConfig,
  isShuttingDown: () => boolean,
): http.Server | null {
  if (!cfg.RELAY_WEBHOOK_PORT) return null;

  const server = http.createServer((req: IncomingMessage, res: ServerResponse) => {
    if (req.method === 'GET' && req.url === '/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, shuttingDown: isShuttingDown() }));
      return;
    }

    if (req.method !== 'POST' || req.url !== '/webhook') {
      res.writeHead(404);
      res.end();
      return;
    }

    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', async () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        const body = JSON.parse(raw) as {
          groupJid?: string;
          waMessageId?: string;
          senderRole?: 'TEACHER' | 'STUDENT';
          text?: string;
        };

        if (!body.groupJid || !body.waMessageId || !body.senderRole || !body.text) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: 'Invalid inbound payload' }));
          return;
        }

        const forwarded = await forwardInbound(cfg, {
          groupJid: body.groupJid,
          waMessageId: body.waMessageId,
          senderRole: body.senderRole,
          text: body.text,
        });
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify(forwarded));
      } catch (err) {
        res.writeHead(502, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: err instanceof Error ? err.message : 'Inbound forward failed' }));
      }
    });
  });

  server.listen(cfg.RELAY_WEBHOOK_PORT, () => {
    console.info(`[relay] inbound webhook listening on :${cfg.RELAY_WEBHOOK_PORT}`);
  });
  return server;
}
