import { z } from 'zod';

const emptyToUndefined = (v: unknown): unknown =>
  typeof v === 'string' && v.trim() === '' ? undefined : v;

const opt = (schema: z.ZodString) => z.preprocess(emptyToUndefined, schema.optional());
const withDefault = (fallback: string) =>
  z.preprocess(emptyToUndefined, z.string().min(1).default(fallback));

const EnvSchema = z.object({
  DATABASE_URL: z.string().min(1),
  AUTH_SECRET: z.string().min(16),
  NEXT_PUBLIC_SUPABASE_URL: opt(z.string().url()),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: opt(z.string().min(1)),
  SUPABASE_SERVICE_ROLE_KEY: opt(z.string().min(1)),
  SUPABASE_JWT_SECRET: opt(z.string().min(16)),
  R2_ACCOUNT_ID: opt(z.string().min(1)),
  R2_ACCESS_KEY_ID: opt(z.string().min(1)),
  R2_SECRET_ACCESS_KEY: opt(z.string().min(1)),
  R2_BUCKET: withDefault('almaed-files'),
  R2_PUBLIC_URL: opt(z.string().url()),
  GOOGLE_CLIENT_ID: opt(z.string().min(1)),
  GOOGLE_CLIENT_SECRET: opt(z.string().min(1)),
  GOOGLE_WORKSPACE_REFRESH_TOKEN: opt(z.string().min(1)),
  YOUTUBE_CLIENT_ID: opt(z.string().min(1)),
  YOUTUBE_CLIENT_SECRET: opt(z.string().min(1)),
  YOUTUBE_REFRESH_TOKEN: opt(z.string().min(1)),
  INNGEST_EVENT_KEY: opt(z.string().min(1)),
  INNGEST_SIGNING_KEY: opt(z.string().min(1)),
  GEMINI_API_KEY: opt(z.string().min(1)),
  GEMINI_MODEL: withDefault('gemini-3.5-flash-lite'),
  RESEND_API_KEY: opt(z.string().min(1)),
  EMAIL_FROM: withDefault('AlmaEd <noreply@almaed.local>'),
  RELAY_SIGNING_SECRET: opt(z.string().min(16)),
  VAPID_PUBLIC_KEY: opt(z.string().min(1)),
  VAPID_PRIVATE_KEY: opt(z.string().min(1)),
  RAZORPAY_KEY_ID: opt(z.string().min(1)),
  RAZORPAY_KEY_SECRET: opt(z.string().min(1)),
  RAZORPAY_WEBHOOK_SECRET: opt(z.string().min(1)),
  TOKEN_SEAL_KEY: opt(z.string().length(64)),
});

export type AppEnv = z.infer<typeof EnvSchema>;

let cachedEnv: AppEnv | null = null;

export function getEnv(): AppEnv {
  if (cachedEnv) return cachedEnv;
  const parsed = EnvSchema.safeParse(process.env);
  if (!parsed.success) {
    const missing = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid environment configuration: ${missing}`);
  }
  cachedEnv = parsed.data;
  return cachedEnv;
}

export function requireEnvKey<K extends keyof AppEnv>(key: K): NonNullable<AppEnv[K]> {
  const val = getEnv()[key];
  if (val === undefined || val === '') {
    throw new Error(`Missing required environment variable: ${String(key)}`);
  }
  return val as NonNullable<AppEnv[K]>;
}
