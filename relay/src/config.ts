import { z } from 'zod';

const RelayConfigSchema = z.object({
  ALMAED_API_URL: z.string().url(),
  RELAY_SIGNING_SECRET: z.string().min(16),
  GOWA_BASE_URL: z.string().url(),
  GOWA_BASIC_AUTH: z.string().min(3),
  GOWA_DEFAULT_DEVICE_ID: z.string().optional(),
  DEFAULT_COUNTRY_CODE: z.string().regex(/^\d{1,4}$/).default('91'),
  POLL_INTERVAL_MS: z.coerce.number().int().min(3000).default(15_000),
  CONCURRENCY: z.coerce.number().int().min(1).max(10).default(3),
  REQUEST_TIMEOUT_MS: z.coerce.number().int().min(3000).default(15_000),
  RELAY_WEBHOOK_PORT: z.coerce.number().int().min(1).max(65535).optional(),
});

export type RelayConfig = z.infer<typeof RelayConfigSchema>;

export function loadRelayConfig(): RelayConfig {
  try {
    process.loadEnvFile();
  } catch {
    // .env is optional when env vars are provided by PM2 / systemd / Docker
  }

  const parsed = RelayConfigSchema.safeParse(process.env);
  if (!parsed.success) {
    const missing = parsed.error.issues
      .map((i) => `  - ${i.path.join('.')}: ${i.message}`)
      .join('\n');
    console.error(
      `[relay] Invalid or missing environment variables.\n` +
        `Create relay/.env from relay/.env.example (cp .env.example .env) and set:\n${missing}`,
    );
    process.exit(1);
  }
  return parsed.data;
}
