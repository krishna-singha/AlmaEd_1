<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

# AlmaEd v2 Agent Guide

See `docs/ARCHITECTURE.md` for design decisions, `docs/SYSTEM_DESIGN.md` for system design, and `CONTRIBUTING.md` for setup and PR checks.

## Commands

```bash
npm run dev          # start Next.js dev server
npm run typecheck    # tsc --noEmit
npm run lint         # eslint .
npm test             # node --import tsx --test test/**/*.test.ts
npm run build        # next build
npm run db:generate  # prisma generate
npm run db:push      # prisma db push
npm run db:seed      # tsx prisma/seed.ts
```

## Key Conventions

- **Next.js 16 Server Actions + `redirect()`**: Never call `redirect()` inside a `try { ... } catch` block — `redirect()` throws `NEXT_REDIRECT`, which `catch` would intercept as an error. Store error state in a variable and call `redirect()` after `try / catch`.
- **Environment**: `src/modules/platform/env.ts` validates env vars with Zod. Keep `.env` and `.env.example` in sync.
- **Prisma 7**: Config lives in `prisma.config.ts` and `prisma/schema.prisma`. Always run `npm run db:generate` after schema edits.
- **Navigation**: Sidebar sections for `ADMIN`, `TEACHER`, `STUDENT`, and `GUARDIAN` live in `src/shared/nav.ts`. Keep labels short enough to fit on a single line.
- **Student Ratings**: Students can only rate classes (`ClassFeedback`) where they have an `Attendance` record with `PRESENT` or `LATE`.
- **Queues**: `/admin/queues` monitors `Delivery`, `Outbox`, `Class` recording jobs, `ClassTranscript` AI jobs, and `WebhookEvent`, with `LiveRefresh` auto-sync.
