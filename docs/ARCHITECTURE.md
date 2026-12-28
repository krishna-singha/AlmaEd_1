# Architecture

## Overview

AlmaEd v2 is a role-based online coaching platform (`ADMIN`, `TEACHER`, `STUDENT`, `GUARDIAN`) built as a modular Next.js 16 App Router application with PostgreSQL via Prisma 7.

## Roles & Access Control

- **Authentication**: NextAuth v5 (`src/modules/identity/auth.ts` & `src/modules/identity/auth.config.ts`) supporting:
  - **Credentials** (`email` + `bcryptjs` `passwordHash`) with login rate limiting.
  - **Google OAuth** (enabled automatically when `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` are set) — strictly **invite-only**: never auto-creates accounts and blocks unregistered, inactive, or deleted emails with `AccessDenied`.
- **Route Enforcement**: `src/proxy.ts` (Next.js 16 middleware) restricts `/admin`, `/teacher`, `/student`, and `/guardian` prefixes by role.
- **Server Guards & Ownership**: Server Actions and pages use `requireRole(...)` (`src/modules/identity/guards.ts`) and scope queries by `session.user.id` / batch membership.

## Module Layout (`src/modules/`)

- `identity/` — Auth, role guards, password reset tokens, invite/welcome emails, onboarding, guardian consents.
- `scheduling/` — Batches, classes, availability, leaves, holidays, weekly top-up, past-class guards, overlap checks, and calendar data (including reschedule history from `AuditLog`).
- `meetings/` — Google Meet provisioning, Google Calendar auto-sync, join-window checks (`30m` before start via `JOIN_OPEN_MINUTES_BEFORE`), Cloudflare R2 multipart staging, and automated YouTube Unlisted upload (including re-uploads).
- `learning/` — Attendance (`PRESENT`, `LATE`, `ABSENT`, `EXCUSED`), class notes, quizzes, OMR grading, resources, homework.
- `insights/` — Gemini transcript analysis (`GEMINI_MODEL`), class reports, analytics, DPDP transcript retention purge.
- `ai-class/` — Interactive AI Classroom & AI Revision with daily usage caps and guardian consent checks.
- `billing/` — Payments, Razorpay webhooks, teacher pay rates, payouts.
- `comms/` — Outbox, delivery queue (`EMAIL` via Resend, `PUSH` via `web-push`, `WHATSAPP` via `relay/`), modular email templates (`core`, `welcome`, `class-reminder`, `fee-reminder`, `payment-receipt`, `schedule-change`, `message`), and doubt chat.
- `platform/` — Prisma client, env validation (`env.ts`), encryption (`crypto.ts`), R2 S3 storage (`storage.ts`), audit log, Inngest client & functions (`inngest.ts`).

## Background Jobs (Inngest)

All **10** functions are defined in `src/modules/platform/inngest.ts` and served at `/api/inngest`:

1. `outboxSweep` (`* * * * *`) — Publishes pending `Outbox` events to Inngest.
2. `processEmailDeliveries` (`* * * * *`) — Sends due `EMAIL` deliveries with a 2-minute lease.
3. `processPushDeliveries` (`* * * * *`) — Sends due `PUSH` notifications.
4. `provisionMeetLink` (`class.scheduled`) — Creates Google Meet link for scheduled classes.
5. `collectMeetNotes` (`0 * * * *`) — Collects Gemini Docs/Recordings, retries `PENDING` transcripts, and cleans expired R2 staging.
6. `dailyMaintenance` (`0 2 * * *`) — Tops up weekly classes, purges expired transcript text, and expires past-due deliveries.
7. `publishStagedRecording` (`recording/staged`, 3 retries) — Streams 24h staged R2 video to YouTube (`unlisted`), stores `driveRecordingUrl`, marks `PUBLISHED`, and deletes the R2 object.
8. `sweepStagedRecordings` (`*/10 * * * *`) — Safety-net sweeper picking up to 5 recordings still in `STAGED` (including re-uploads) with no active lease.
9. `syncGoogleCalendarsCron` (`*/15 * * * *`) — Reconciles all connected users' Google Calendars.
10. `syncClassGoogleCalendars` (`class.scheduled`, `class.rescheduled`, `class.cancelled`) — Immediately syncs Google Calendars for affected batches.

## Recording & AI Notes Pipeline

1. Teacher records locally + captures captions (`.txt` / `.vtt`).
2. Browser uploads video directly to R2 via multipart presigned URLs (`/api/recordings/multipart` → `/api/recordings/complete`), setting `recordingStatus: 'STAGED'`, 24h expiry, and emitting `recording/staged`.
3. `publishStagedRecording` (or the 10-minute `sweepStagedRecordings` sweeper) acquires a 15-minute lease for `STAGED` / `FAILED` classes (supporting both new uploads and re-uploads), streams R2 → YouTube (`unlisted`), stores `driveRecordingUrl`, marks `PUBLISHED`, and deletes the R2 staging file.
4. Transcript `.txt`/`.vtt` is analysed by Gemini (`GEMINI_MODEL`) and stored in `ClassTranscript` (`READY`).

## Diagrams

### High-Level Platform Architecture

```mermaid
flowchart LR
  User["Browser (Admin / Teacher / Student / Guardian)"] --> Next["Next.js 16 App Router (Vercel bom1)"]
  Next --> Auth["NextAuth v5 (Credentials + Invite-Only Google OAuth)"]
  Next --> DB[("PostgreSQL / Supabase (Prisma 7)")]
  Next --> R2[("Cloudflare R2 (Multipart Staging & Files)")]
  Next --> Inngest["Inngest Workers (/api/inngest)"]
  Inngest --> DB
  Inngest --> Resend["Resend Email API"]
  Inngest --> Push["Web Push (VAPID)"]
  Inngest --> GCal["Google Calendar & Meet API"]
  Inngest --> YT["YouTube Data API v3 (Unlisted)"]
  Inngest --> Gemini["Google Gemini API"]
  Relay["WhatsApp Relay (Oracle VM)"] --> Next
```

### Recording & AI Notes Pipeline

```mermaid
sequenceDiagram
  participant T as Teacher Browser
  participant API as Next.js API (/api/recordings/*)
  participant R2 as Cloudflare R2 (24h Staging)
  participant ING as Inngest (publishStagedRecording / sweepStagedRecordings)
  participant YT as YouTube (Unlisted)
  participant GEM as Gemini API
  participant DB as PostgreSQL

  T->>API: Request multipart presigned URLs
  API-->>T: Part upload URLs
  T->>R2: Upload chunks directly
  T->>API: POST /api/recordings/complete
  API->>DB: Mark Class STAGED (24h expiry, keeps old URL on re-upload)
  API-->>ING: Emit recording/staged
  Note over ING: Safety-net cron also sweeps STAGED every 10 min
  ING->>DB: Acquire 15m lease (STAGED / FAILED)
  ING->>R2: Stream staged video
  ING->>YT: Upload as Unlisted video
  YT-->>ING: Video URL
  ING->>DB: Save driveRecordingUrl, status = PUBLISHED
  ING->>R2: Delete temporary staging object
  T->>API: Upload .txt/.vtt captions
  API->>GEM: Analyse transcript (GEMINI_MODEL)
  GEM-->>API: Summary, topics, homework, questions
  API->>DB: Save ClassTranscript (READY)
```

### Notification & Outbox Delivery Lifecycle

```mermaid
stateDiagram-v2
  [*] --> PENDING: Enqueued (dueAt, expiresAt)
  PENDING --> SENDING: Claimed by Inngest / Relay (2m lease)
  SENDING --> SENT: Provider ack (Resend / VAPID / WhatsApp)
  SENDING --> FAILED: Max attempts reached or error
  FAILED --> PENDING: Admin Retry (/admin/queues)
  PENDING --> EXPIRED: expiresAt <= now (dailyMaintenance / Cleanup)
  PENDING --> CANCELLED: Admin Cancel / Class Cancelled
```
