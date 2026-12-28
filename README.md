# AlmaEd - EdTech Platform

Online coaching platform connecting **Admins**, **Teachers**, **Students**, and **Parents / Guardians** for live classes, scheduling, attendance, recordings, AI class summaries, quizzes, fees, and multi-channel notifications.

**New here? Start with [How each feature works](#how-each-feature-works)** below: every feature, who uses it, where it is on the site, and which files, tables, and background jobs make it work.

For architecture and diagrams see [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md). For full production deployment steps see [`docs/PRODUCTION_SETUP.md`](./docs/PRODUCTION_SETUP.md).

## Stack

- **Framework**: Next.js 16 (App Router, Turbopack, React 19, Server Actions) + TypeScript
- **Database**: PostgreSQL (Supabase) accessed through Prisma 7 (`@prisma/adapter-pg`)
- **File storage**: Cloudflare R2 (resources, class materials, photos, and 24h video staging via multipart presigned URLs)
- **Video hosting**: YouTube Data API v3 (Unlisted auto-uploads streamed from R2 staging)
- **Auth**: NextAuth (Auth.js v5) — Credentials (`bcryptjs`) + invite-only Google OAuth
- **Background jobs**: Inngest (`/api/inngest`, 10 functions) + PostgreSQL `Outbox` & `Delivery` tables
- **AI**: Google Gemini (`GEMINI_MODEL`, default `gemini-3.5-flash-lite`)
- **Notifications**: Resend (`EMAIL`), Web Push (`PUSH` via `web-push` VAPID), and WhatsApp Relay (`relay/`)
- **Payments**: Razorpay (optional Payment Links + webhook)
- **Hosting**: Vercel (`bom1` Mumbai region via `vercel.json`)

## Getting started

```bash
npm install
cp .env.example .env      # fill in real values (see below)
npm run db:generate
npm run db:push           # sync Prisma schema to dev DB
npx prisma db execute --file prisma/sql/001_invariants_and_rls.sql
npm run db:seed           # creates the first admin account
npm run dev
```

App runs at `http://localhost:3000`.

In a **second terminal**, start the local Inngest dev server so background jobs (reminders, outbox events, Google Calendar sync, and local YouTube auto-uploads) execute:

```bash
npx inngest-cli@latest dev
```

Inngest Dev UI runs at `http://localhost:8288`.

> **Note:** In Next.js, `.env.local` overrides `.env`. Avoid keeping empty keys in `.env.local` or they will wipe out values from `.env`.

### Environment variables

See [`.env.example`](./.env.example) for the full annotated list (validated with Zod in `src/modules/platform/env.ts`). Key ones:

- `DATABASE_URL` / `DIRECT_URL` — Supabase Postgres. `DATABASE_URL` must be the **pooled** connection string (port `6543`, `?pgbouncer=true`); `DIRECT_URL` is the direct connection (port `5432`) for schema commands.
- `AUTH_SECRET` / `AUTH_URL` — NextAuth v5 session secret and base URL (e.g. `http://localhost:3000` locally, `https://<domain>` in prod).
- `NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_ANON_KEY` / `SUPABASE_SERVICE_ROLE_KEY` / `SUPABASE_JWT_SECRET` — Realtime chat JWTs and server access (`service_role` and `JWT_SECRET` are server-only).
- `R2_ACCOUNT_ID` / `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` / `R2_BUCKET` — Cloudflare R2 storage for files and 24h recording staging. Leave `R2_PUBLIC_URL` blank to serve via presigned URLs.
- `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` / `GOOGLE_WORKSPACE_REFRESH_TOKEN` — Meet links, Calendar sync, Docs notes, and invite-only Google sign-in.
- `YOUTUBE_REFRESH_TOKEN` — Unlisted YouTube auto-upload (`YOUTUBE_CLIENT_ID` and `YOUTUBE_CLIENT_SECRET` are optional and fall back to the Google OAuth credentials).
- `GEMINI_API_KEY` / `GEMINI_MODEL` / `AI_CLASS_DAILY_DOUBTS` — Gemini transcript analysis and AI Classroom/Revision.
- `RESEND_API_KEY` / `EMAIL_FROM` — Transactional and branded emails (welcome, reminders, receipts, announcements).
- `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` — Free Web Push notifications.
- `RELAY_SIGNING_SECRET` — HMAC secret shared with the WhatsApp relay (`relay/`).
- `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` / `RAZORPAY_WEBHOOK_SECRET` — Optional online fee payments.
- `INNGEST_EVENT_KEY` / `INNGEST_SIGNING_KEY` — Inngest Cloud keys. Use `INNGEST_DEV="1"` **locally only** (remove it in production).
- `TOKEN_SEAL_KEY` — 64-char hex (32-byte) key for AES-256-GCM encryption of OAuth and Push tokens.
- `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` — Used once by `npm run db:seed`. Change the password after first login.

## How each feature works

A plain-language map of the site for anyone joining the project. All times are **IST (`Asia/Kolkata`)**.

### 1. The big picture

| Piece | What it is |
| --- | --- |
| Website | Next.js 16 (App Router) on Vercel (`bom1`). Pages live in `src/app/`, domain logic in `src/modules/`, shared helpers in `src/shared/`, UI components in `src/components/`. Forms use Server Actions. |
| Database | PostgreSQL on Supabase via Prisma 7 (`prisma/schema.prisma`, `src/modules/platform/prisma.ts`). SQL invariants & RLS live in `prisma/sql/001_invariants_and_rls.sql`. |
| Logins | NextAuth v5 (`src/modules/identity/auth.ts`). Four roles: **Admin**, **Teacher**, **Student**, **Guardian** (parent). Supports email + password (`bcryptjs`) with lockout after 10 wrong attempts in 15 min (`LoginAttempt`), plus **invite-only Google OAuth** when `GOOGLE_CLIENT_ID` & `GOOGLE_CLIENT_SECRET` are set (never auto-creates accounts; unknown/inactive emails see `AccessDenied`). `src/proxy.ts` gates `/admin`, `/teacher`, `/student`, and `/guardian` by role. |
| Email | Sent via Resend (`src/modules/comms/email.ts`). All HTML/text templates live in `src/modules/comms/email-template/` (`core`, `welcome`, `class-reminder`, `fee-reminder`, `payment-receipt`, `schedule-change`, `message`) with inline CID logo branding (`public/email-logo.png`). |
| Push & WhatsApp | Free Web Push (`src/modules/comms/push.ts`, `public/push-sw.js`) and a streamlined WhatsApp relay (`relay/`, HMAC-signed requests to `/api/relay/*`). |
| AI | Google Gemini (`src/modules/insights/meet-analysis.ts`, `src/modules/ai-classes/tutor.ts`). PII is redacted/blocked before sending (`checkContactDetails`, `redactPii`). |
| Observability | Admin → **Queues** (`/admin/queues`) monitors `Delivery`, `Outbox`, `Class` recording jobs, `ClassTranscript` AI jobs, and `WebhookEvent`, with 5s `LiveRefresh`. Health endpoint at `GET /api/health`. |

#### Background jobs (Inngest — `/api/inngest`)

All **10** jobs are defined in `src/modules/platform/inngest.ts` and registered in `src/app/api/inngest/route.ts`:

| Function ID | Trigger / Schedule | What it does |
| --- | --- | --- |
| `outbox-sweep` | Every minute (`* * * * *`) | Publishes pending `Outbox` events to Inngest. |
| `process-email-deliveries` | Every minute (`* * * * *`) | Sends due `EMAIL` deliveries with a 2-minute lease (`FOR UPDATE SKIP LOCKED`). |
| `process-push-deliveries` | Every minute (`* * * * *`) | Sends due `PUSH` notifications via `web-push`. |
| `provision-meet-link` | Event: `class.scheduled` | Creates the Google Meet link for newly scheduled classes (also attempted immediately on schedule). |
| `collect-meet-notes` | Hourly (`0 * * * *`) | Collects Gemini Docs/Recordings, retries `PENDING` transcripts, and cleans expired R2 staging objects. |
| `daily-maintenance` | Daily 2:00 AM (`0 2 * * *`) | Tops up weekly classes, purges expired transcript `rawText`, and expires past-due deliveries. |
| `publish-staged-recording` | Event: `recording/staged` (3 retries) | Streams 24h staged R2 video directly to YouTube (`unlisted`), stores `driveRecordingUrl`, marks `PUBLISHED`, and deletes the R2 object. |
| `sweep-staged-recordings` | Every 10 min (`*/10 * * * *`) | Safety-net sweeper picking up to 5 recordings still in `STAGED` (new uploads **and** re-uploads) with no active lease. |
| `sync-google-calendars-cron` | Every 15 min (`*/15 * * * *`) | Reconciles all connected users' Google Calendars. |
| `sync-class-google-calendars` | Events: `class.scheduled`, `class.rescheduled`, `class.cancelled` | Immediately syncs affected batches' Google Calendars. |

> **Important:** In production, **do not** set `INNGEST_DEV="1"`. Connect the Vercel project in Inngest Cloud (with `/api/inngest` path and Deployment Protection bypass key if enabled) so all 10 functions show as **Synced**.

### 2. Classes and scheduling

| Feature | Who / where | How it works |
| --- | --- | --- |
| Batches & weekly slots | Admin → Batches (`/admin/batches`, `/admin/batches/[id]`) | A batch has one primary teacher, optional co-teachers (`BatchCoTeacher`), one or more students (`BatchStudent`), duration, timezone, and weekly slots (`WeeklySlot`). `src/modules/scheduling/batches.ts`, `weekly-topup.ts`. |
| Scheduling & overlap protection | Admin → Batch → Classes / Calendar | Checks teacher & student `Availability`, `Leave`, and `Holiday` records (`src/modules/scheduling/classes.ts`). The Postgres exclusion constraint `class_no_teacher_overlap` (`23P01`) guarantees zero teacher double-bookings; `assertStudentsAvailable()` blocks student double-bookings across batches. |
| Past-class guards | Admin → Batch / Calendar | Past `SCHEDULED` classes cannot be rescheduled or cancelled (enforced in both UI and server actions). Rescheduling to a past timestamp is blocked. |
| Calendar & overlap grouping | Admin / Teacher / Student / Guardian → Calendar | Day, Week, Month, and Agenda views (`src/components/schedule-calendar.tsx`, `src/modules/scheduling/calendar-data.ts`). Overlapping classes in Week view group into a stacked deck card (`N classes`) opening a full-width list modal; Day view displays up to 3 lanes plus `+N more`. Batch filter is shown for Admin & Teacher only. |
| Reschedule history | Calendar event modal & grid | Every reschedule logs `AuditLog` (`kind: 'class.rescheduled'`, `entityType: 'class'`, `entityId`, `metadata: { fromIso, toIso }`). Old dates appear with strikethrough inside the modal and as `Moved` slots on the calendar. |
| Reschedule with available slots | Calendar event modal | Selecting **Reschedule** uses `getDayAvailabilityInfo()` to list open/booked slots matching both teacher and student availability (excluding the current class), with holiday/leave warnings. |
| Google Calendar auto-sync & Meet link | Calendar & Join button | Classes auto-sync to connected Google Calendars (`src/modules/meetings/google-calendar-sync.ts`) and support `.ics` feeds (`/api/calendar/feed.ics`). The **Join Meet** button opens **30 minutes** before `scheduledAt` (`JOIN_OPEN_MINUTES_BEFORE` in `src/modules/meetings/join-window.ts`). |
| Availability, leave & holidays | Teacher / Student / Admin → Availability | Unified `Availability` (`weekday`, `start`, `end`) and `Leave` (`startDate`, `endDate`) models plus global `Holiday` dates. |
| Reschedule requests | Teacher / Student / Guardian → Reschedule; Admin → Reschedules | Users request moves; admins approve or decline with conflict checks (`RescheduleRequest`). |
| Search & activity log | Admin → Search (`/admin/search`), Activity (`/admin/activity`) | Global search across users/batches (`/api/admin/search`) and full audit trail (`AuditLog`). |

### 3. During and after a class

| Feature | Who / where | How it works |
| --- | --- | --- |
| Recordings & R2 → YouTube auto-upload | Teacher → Recordings (`/teacher/recordings`), Guide (`/teacher/recordings/guide`), Admin → Recordings (`/admin/recordings`) | Browser uploads video directly to Cloudflare R2 via multipart presigned URLs (`/api/recordings/multipart` → `/api/recordings/complete`), marking the class `STAGED` with a 24h expiry. Inngest (`publish-staged-recording` + 10-min `sweep-staged-recordings`) acquires a 15-min lease for `STAGED`/`FAILED` classes (works for both **new uploads and re-uploads**), streams R2 → YouTube (`unlisted`), saves `driveRecordingUrl`, marks `PUBLISHED`, and deletes the R2 object. `src/modules/meetings/youtube-upload.ts`. |
| AI transcript analysis | Teacher → Recordings / Classes, Admin → Class reports (`/admin/class-reports`) | Upload `.txt`/`.vtt` captions or collect Gemini Meet docs. Gemini (`GEMINI_MODEL`) produces structured summary, topics, homework, and student questions stored in `ClassTranscript` (`READY`). `src/modules/insights/meet-analysis.ts`, `transcript-action.ts`. |
| Student recordings playlist | Student → Recordings (`/student/recordings`) | YouTube-style playlist alongside teacher notes, Gemini AI summaries, and batch materials. |
| Attendance | Teacher → Classes (`/teacher/classes`), Admin → Batch | Marks `PRESENT`, `LATE`, `ABSENT`, or `EXCUSED` per student (`src/modules/learning/attendance.ts`). |
| Present-only class ratings | Student → History (`/student/history`) | Students can rate classes (`ClassFeedback`) **only** where they have an `Attendance` record with `PRESENT` or `LATE`. |
| Class materials & notes | Teacher → Prep (`/teacher/classes/[id]/prep`), Classes | Attach notes, homework, files (stored in R2), and topic updates per class (`ClassMaterial`, `ClassNote`). |

### 4. Learning tools & AI classes

| Feature | Who / where | How it works |
| --- | --- | --- |
| Quizzes & OMR | Teacher → Quizzes (`/teacher/quizzes`), Student → Quizzes (`/student/quizzes`, `[id]`) | Quiz creation, attempts, scoring, and JEE-style `+plus/-minus` OMR grading (`src/modules/learning/quizzes.ts`, `omr.ts`). |
| Resources & homework | Batch pages | Upload assignments, tests, and notes (`Resource`, `HomeworkSubmission`). `src/modules/learning/resources.ts`. |
| Doubt chat | Floating chat (`/api/chat/*`) | Realtime student–teacher doubt threads powered by Supabase Realtime JWTs (`src/modules/comms/realtime.ts`, `doubt.ts`) with PII checks. |
| Recorded courses | Public `/courses`, Admin → Courses, Student → Courses | Video courses with lesson progress tracking (`CourseProgress`). |
| AI Classroom & AI Revision | Student → `/student/ai-class`, `/student/ai-general`; Admin → `/admin/ai-classes`, `/admin/cohorts` | Interactive AI tutoring with mastery tracking, rough-work checking (`/api/ai-class/work-check`), daily limits, and guardian consent checks (`src/modules/ai-classes/`). |

### 5. Identity, families & notifications

| Feature | Who / where | How it works |
| --- | --- | --- |
| Welcome & invite emails | Automatic on invite (`src/modules/identity/invite.ts`) | Role-aware branded template (`src/modules/comms/email-template/welcome.ts`) supporting both password-setup link onboarding (`setPasswordUrl`) and temporary-password credential onboarding (`temporaryPassword`). |
| Password reset | `/forgot-password`, `/reset-password` | Stateless HMAC-SHA256 token (`src/modules/identity/reset-token.ts`) valid for 1 hour, auto-invalidated once `passwordHash` changes. Confirmation avoids email enumeration. |
| Guardians & DPDP consents | Admin → Guardians (`/admin/guardians`), Agreements (`/admin/agreement`), Guardian → Consents (`/guardian/consents`), Student → Family (`/student/family`) | Links guardians to students (`GuardianStudent`) with relationship, primary flag, and verification timestamp. Tracks per-purpose `Consent` (`CLASSES`, `RECORDING`, `AI_ANALYSIS`, `AI_TUTOR`, `WHATSAPP`). |
| Email composer | Admin → Email (`/admin/email`) | Send branded messages to batches, teachers, students, or guardians; manage opt-outs and view the email delivery queue. |
| Reports & demos | Public `/book`, Admin → Demos (`/admin/demos`), Reports (`/admin/reports`), Guardian → Reports (`/guardian/reports`) | Public demo lead capture and monthly student progress reports (`ProgressReport`). |
| Profile & settings | `/profile`, `/settings` | Account details, password/notification preferences, and Google Calendar connection. |

### 6. Money

| Feature | Who / where | How it works |
| --- | --- | --- |
| Fees & payments | Admin → Payments (`/admin/payments`), Student / Guardian → Payments | Track `PENDING`, `PAID`, `FAILED`, and `REFUNDED` payments (`UPI`, `BANK_TRANSFER`, `CASH`, `OTHER`) with branded receipt emails (`payment-receipt.ts`) and fee reminders (`fee-reminder.ts`). `src/modules/billing/payments.ts`. |
| Razorpay online payments | Optional (`RAZORPAY_*` keys) | Verified webhook handler at `/api/webhooks/razorpay` with idempotent `WebhookEvent` inbox (`src/modules/billing/razorpay.ts`, `src/modules/platform/webhook-inbox.ts`). |
| Teacher payouts & finance | Admin → Payouts (`/admin/payouts`), Finance (`/admin/finance`), Teacher → Earnings (`/teacher/earnings`) | Per-teacher pay rates (`TeacherPayRate`), payouts (`TeacherPayout`), and monthly financial overview. |

### 7. Quick health check

1. **App alive**: `GET https://<your-domain>/api/health` returns `200 OK`.
2. **Queues**: Open `/admin/queues` — confirm `LiveRefresh` syncs cleanly and no unexpected `FAILED` rows sit in `Delivery`, `Outbox`, `Recordings`, `Transcripts`, or `Webhooks`.
3. **Inngest Cloud**: Confirm `almaed` is **Synced** to `https://<your-domain>/api/inngest` with all 10 functions listed, and `INNGEST_DEV` is **not** set in production.
4. **Recording stuck in `STAGED`?** Check **Inngest Cloud → Events** for `recording/staged` (app sync / Deployment Protection bypass key) and confirm `YOUTUBE_REFRESH_TOKEN`, `GOOGLE_CLIENT_ID`/`SECRET`, and `R2_*` are set in production env vars.
5. **Login / DB errors locally?** Check `.env.local` for empty keys overriding `.env`, and confirm Supabase pooler (`:6543`) is active.

## Common commands

```bash
npm run dev          # start Next.js dev server
npm run build        # production build
npm run start        # start production server
npm run typecheck    # tsc --noEmit
npm run lint         # eslint .
npm test             # node --import tsx --test test/**/*.test.ts
npm run db:generate  # prisma generate
npm run db:push      # prisma db push (dev DB)
npm run db:seed      # tsx prisma/seed.ts (creates initial admin)
```

GitHub Actions (`.github/workflows/ci.yml`) runs `typecheck`, `lint`, `test`, `build`, and `cd relay && npm ci && npm run typecheck` on every pull request and push to `main`.

## Project docs

- [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md) — module layout, RBAC, all 10 Inngest jobs, recording pipeline, and Mermaid diagrams.
- [`docs/PRODUCTION_SETUP.md`](./docs/PRODUCTION_SETUP.md) — step-by-step production setup (DNS, Supabase, R2 CORS, Google OAuth, Resend, Razorpay, Inngest Cloud, Vercel, WhatsApp relay).
- [`CONTRIBUTING.md`](./CONTRIBUTING.md) — environment setup and PR checks.
- [`AGENTS.md`](./AGENTS.md) — repository conventions and instructions.
