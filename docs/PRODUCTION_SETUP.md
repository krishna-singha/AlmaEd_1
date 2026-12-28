# Production Setup Guide (AlmaEd v2)

Complete step-by-step checklist for deploying **AlmaEd v2** to production.

---

## 1. Domain & Subdomain Setup (DNS)

If your root domain (e.g. `yourdomain.com`) is already used elsewhere, use **subdomains**:

1. **App subdomain** (for AlmaEd on Vercel): e.g. `app.yourdomain.com` (or `classes.yourdomain.com`)
   - In **Vercel → Project → Settings → Domains**, add `app.yourdomain.com`.
   - In your DNS provider (Cloudflare, Namecheap, GoDaddy, etc.), add the **`CNAME`** record Vercel shows:
     - **Type:** `CNAME`
     - **Name / Host:** `app`
     - **Target / Value:** `cname.vercel-dns.com` *(or the exact target Vercel displays)*
     - **Proxy (if using Cloudflare):** Start with **DNS only** (grey cloud) until Vercel issues the SSL certificate.
   - Set `AUTH_URL="https://app.yourdomain.com"` in Vercel env vars.
   - Set R2 CORS `AllowedOrigins` to `["https://app.yourdomain.com"]`.
   - Set Inngest sync URL to `https://app.yourdomain.com/api/inngest`.
   - Set Razorpay webhook URL to `https://app.yourdomain.com/api/webhooks/razorpay`.

2. **Email subdomain** (for Resend): e.g. `mail.yourdomain.com` *(recommended so it never conflicts with existing MX/SPF records on `yourdomain.com`)*
   - See **Section 7 (Resend)** below for the exact DNS records.

---

## 2. Generate Cryptographic Secrets (Local Terminal)

Run these commands once on your machine and save the outputs for **Vercel Environment Variables**:

```bash
# 1. NextAuth session secret
openssl rand -base64 32

# 2. 32-byte (64-char hex) encryption key for OAuth & Push tokens
openssl rand -hex 32

# 3. WhatsApp relay HMAC signing secret (min 16 chars)
openssl rand -hex 24

# 4. Web Push VAPID keys
npx web-push generate-vapid-keys
```

Map them to:
- `AUTH_SECRET`
- `TOKEN_SEAL_KEY`
- `RELAY_SIGNING_SECRET`
- `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY`

---

## 3. Supabase (PostgreSQL + Realtime)

1. Create a Supabase project in **South Asia (Mumbai — `ap-south-1`)** to match Vercel `bom1`.
2. Go to **Project Settings → Database → Connection string**:
   - **Transaction pooler (port `6543`, `?pgbouncer=true`)** → `DATABASE_URL`
   - **Direct connection (port `5432`)** → `DIRECT_URL`
3. Go to **Project Settings → API**:
   - **Project URL** → `NEXT_PUBLIC_SUPABASE_URL`
   - **`service_role` secret** → `SUPABASE_SERVICE_ROLE_KEY` (server-only; never expose to client)
   - **JWT Secret** → `SUPABASE_JWT_SECRET`
4. Push the Prisma schema and apply invariants/RLS from your local machine (pointing `.env` to production DB):

```bash
npm run db:generate
npm run db:push
npx prisma db execute --file prisma/sql/001_invariants_and_rls.sql
npm run db:seed
```

> Change the seeded admin password immediately after first login.

---

## 4. Cloudflare R2 (Files, Photos & 24h Video Staging)

1. In Cloudflare Dashboard → **R2 Object Storage**, create a bucket named `almaed-files` (or set `R2_BUCKET` to match).
2. Go to **R2 → Manage R2 API Tokens → Create Account API Token**:
   - Permissions: **Object Read & Write** scoped to your bucket.
   - Copy:
     - **Account ID** → `R2_ACCOUNT_ID`
     - **Access Key ID** → `R2_ACCESS_KEY_ID`
     - **Secret Access Key** → `R2_SECRET_ACCESS_KEY`
3. **Configure Bucket CORS** (required for browser direct multipart uploads):
   - Open your bucket → **Settings → CORS Policy** and add:

```json
[
  {
    "AllowedOrigins": ["https://yourdomain.com"],
    "AllowedMethods": ["GET", "PUT", "POST", "HEAD"],
    "AllowedHeaders": ["*"],
    "ExposeHeaders": ["ETag"],
    "MaxAgeSeconds": 3600
  }
]
```

4. *(Optional)* Add an R2 **Lifecycle Rule** on prefix `staging/` to auto-delete objects after 2 days as a safety net (Inngest also deletes them immediately after YouTube upload).
5. Leave `R2_PUBLIC_URL` empty to serve files via secure presigned URLs.

---

## 5. Google Cloud (Meet, Calendar, Docs & YouTube Auto-Upload)

1. Create/select a project in [Google Cloud Console](https://console.cloud.google.com/).
2. Enable these APIs under **APIs & Services → Library**:
   - **Google Calendar API**
   - **Google Docs API**
   - **Google Drive API**
   - **YouTube Data API v3**
3. Configure **OAuth consent screen**:
   - Set **Publishing status** to **In production** (critical — in *Testing* mode, refresh tokens expire every 7 days!).
   - Add scopes: `calendar`, `documents.readonly`, `drive.readonly`, `youtube.upload`.
4. Create **OAuth 2.0 Client ID** (Web application):
   - Add Authorized redirect URIs:
     - `https://app.yourdomain.com/api/auth/callback/google` *(for invite-only Google sign-in)*
     - `https://developers.google.com/oauthplayground` *(for one-time token generation)*
   - Copy `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.
5. Generate refresh tokens via [OAuth Playground](https://developers.google.com/oauthplayground) (gear icon → **Use your own OAuth credentials**):
   - **Workspace token (`GOOGLE_WORKSPACE_REFRESH_TOKEN`)**: authorize Calendar + Docs + Drive scopes with your admin Google Workspace account.
   - **YouTube token (`YOUTUBE_REFRESH_TOKEN`)**: authorize `https://www.googleapis.com/auth/youtube.upload` with the YouTube channel account where unlisted class recordings should be published.
   - *(If using the same Google Cloud OAuth app for YouTube, `YOUTUBE_CLIENT_ID` and `YOUTUBE_CLIENT_SECRET` can be left blank and will default to `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`.)*

---

## 6. Google Gemini AI

1. Create an API key in [Google AI Studio](https://aistudio.google.com/) (enable Paid Tier 1 if handling high volume).
2. Set:
   - `GEMINI_API_KEY`
   - `GEMINI_MODEL="gemini-3.5-flash-lite"`
   - `AI_CLASS_DAILY_DOUBTS="30"`

---

## 7. Resend (Production Email on a Subdomain)

Using a dedicated subdomain like `mail.yourdomain.com` is **recommended by Resend** and won't touch your root domain's existing email/MX records:

1. In [Resend](https://resend.com/) → **Domains → Add Domain**, enter **`mail.yourdomain.com`** (and pick region, e.g. `ap-south-1` / Mumbai).
2. Resend will give you **3–4 DNS records** (exact hostnames depend on your DNS provider — if your DNS panel auto-appends `yourdomain.com`, only paste the subdomain prefix):
   - **DKIM (`TXT`)**: Name `resend._domainkey.mail` → Value given by Resend.
   - **SPF (`MX` + `TXT`)**: Name `send.mail` → `MX` (`feedback-smtp.ap-south-1.amazonses.com` or what Resend shows, priority `10`) and `TXT` (`v=spf1 include:amazonses.com ~all`).
   - **DMARC (`TXT`, optional/recommended)**: Name `_dmarc.mail` → `v=DMARC1; p=none;`.
   - *(If using Cloudflare DNS, keep Proxy **OFF / DNS only** for all Resend records.)*
3. Click **Verify DNS Records** in Resend (usually verifies in 1–5 minutes).
4. Create a **Sending API Key** → `RESEND_API_KEY`.
5. Set `EMAIL_FROM="AlmaEd <hello@mail.yourdomain.com>"` (must match the verified subdomain!).

---

## 8. Razorpay (Payments & Webhooks)

1. Switch Razorpay Dashboard to **Live Mode**.
2. Go to **Account & Settings → API Keys** → generate Live Key ID & Secret:
   - `RAZORPAY_KEY_ID`
   - `RAZORPAY_KEY_SECRET`
3. Go to **Account & Settings → Webhooks → Add New Webhook**:
   - **Webhook URL**: `https://yourdomain.com/api/webhooks/razorpay`
   - **Active Events**: `payment.captured`, `payment.failed`, `order.paid`
   - **Secret**: set a strong secret → `RAZORPAY_WEBHOOK_SECRET`

---

## 9. Inngest Cloud (Background Jobs)

1. Create an account/app at [Inngest Cloud](https://www.inngest.com/).
2. Select **Production** in the environment switcher, then go to **Settings** in the left sidebar:
   - **Settings → Event Keys** (create/copy key) → `INNGEST_EVENT_KEY`
   - **Settings → Signing Key** (starts with `signkey-prod-...`) → `INNGEST_SIGNING_KEY`
   - *(Tip: Use **Integrations → Vercel** to auto-sync both keys and your app URL. If Vercel Deployment Protection is enabled, generate a **Protection Bypass for Automation** secret in Vercel and paste it into Inngest's **Deployment protection key** field.)*
   - Ensure `/api/inngest` is listed under **Path information**.
3. **Do NOT set `INNGEST_DEV` in production** (keep `INNGEST_DEV="1"` in local `.env` only).
4. You will sync the app URL (`https://yourdomain.com/api/inngest`) right after deploying to Vercel.

---

## 10. Deploy to Vercel

1. Push your repository to GitHub/GitLab/Bitbucket.
2. Import the project in [Vercel](https://vercel.com/).
   - `vercel.json` already pins the region to `bom1` (Mumbai).
3. Add **all** environment variables from `.env.example` in **Vercel → Project → Settings → Environment Variables** (Production):
   - Set `AUTH_URL="https://yourdomain.com"` (exact `https://` URL, no trailing slash).
4. Click **Deploy**.
5. Add your custom domain under **Vercel → Project → Settings → Domains** and update the DNS `A` / `CNAME` records as instructed by Vercel until SSL shows valid.
6. Return to **Inngest Cloud → Apps → Sync App** and enter `https://yourdomain.com/api/inngest`. Verify all **10** functions appear:
   - `outbox-sweep`
   - `process-email-deliveries`
   - `process-push-deliveries`
   - `provision-meet-link`
   - `collect-meet-notes`
   - `daily-maintenance`
   - `publish-staged-recording`
   - `sweep-staged-recordings`
   - `sync-google-calendars-cron`
   - `sync-class-google-calendars`

---

## 11. WhatsApp Relay (`relay/` on Oracle VM / VPS)

1. On your always-on VPS (e.g., Oracle VM `almaed-relay`), update the relay config with:
   - `APP_URL="https://yourdomain.com"`
   - `RELAY_SIGNING_SECRET` (exact same value as Vercel)
2. Ensure the relay process (PM2 / systemd) is running and WhatsApp session is paired/authenticated so `/api/relay/claim`, `/api/relay/ack`, and `/api/relay/inbound` succeed.

---

## 12. Post-Deploy Verification Checklist

- [ ] `GET https://yourdomain.com/api/health` returns `200 OK`.
- [ ] Admin login works and seeded password has been changed.
- [ ] `/admin/queues` shows `Live · 5s` and no unexpected `FAILED` jobs.
- [ ] Test **Email**: send an email to an external address and verify `SENT` in `/admin/queues`.
- [ ] Test **R2 Multipart + YouTube**: upload a short test `.mp4` as teacher → confirm it stages in R2, Inngest `publish-staged-recording` publishes it Unlisted to YouTube, deletes the R2 object, and it plays in `/student/recordings`.
- [ ] Test **Gemini AI**: upload a `.txt` transcript → confirm `ClassTranscript` becomes `READY` with `gemini-3.5-flash-lite` and appears in `/student/recordings` under **AI Notes & Topics**.
- [ ] Test **Razorpay Webhook**: verify webhook delivery returns `200` in Razorpay Dashboard.
