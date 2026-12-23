# AlmaEd v2

Online tutoring platform built with Next.js 16, React 19, Prisma 7, PostgreSQL (Supabase), Inngest, Cloudflare R2, YouTube Data API v3, Google Gemini, Resend, and a WhatsApp relay.

## Quick Start

```bash
npm install
cp .env.example .env
npm run db:push
npm run db:seed
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

In a second terminal, start the local Inngest dev server to run background jobs:

```bash
npx inngest-cli@latest dev
```

## Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start Next.js dev server |
| `npm run build` | Production build |
| `npm run start` | Start production server |
| `npm run typecheck` | Run `tsc --noEmit` |
| `npm run lint` | Run ESLint |
| `npm test` | Run unit tests (`node --import tsx --test test/**/*.test.ts`) |
| `npm run db:generate` | Generate Prisma Client |
| `npm run db:push` | Push Prisma schema to database |
| `npm run db:seed` | Seed initial admin user |

## Core Features & Routes

- **Admin (`/admin`)**: Batches, schedules, availability, demos, students, teachers, guardians, onboarding, agreements, payments/finance, teacher payouts, AI classes, class reports, recordings, and **Jobs & Queues** (`/admin/queues`).
- **Teacher (`/teacher`)**: Dashboard, **Classes & Attendance** (`/teacher/classes`), calendar, availability, reschedules, quizzes, recordings & `.txt`/`.vtt` AI transcript uploads (`/teacher/recordings`), upload guide, and earnings.
- **Student (`/student`)**: Dashboard, **Recordings & Notes Playlist** (`/student/recordings`), **Class History** (`/student/history`, present-only ratings), calendar, availability, reschedules, courses, quizzes, AI Classroom & AI Revision, fees, and family.
- **Guardian (`/guardian`)**: Family overview, calendar, consents, reschedules, fees & payments, and progress reports.

See [docs/ARCHITECTURE.md](./docs/ARCHITECTURE.md), [docs/SYSTEM_DESIGN.md](./docs/SYSTEM_DESIGN.md), [docs/ARCHITECTURE_DIAGRAMS.md](./docs/ARCHITECTURE_DIAGRAMS.md), and [AGENTS.md](./AGENTS.md) for system design and developer notes.
