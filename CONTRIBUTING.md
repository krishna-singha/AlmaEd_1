# Contributing

Private-team project. This doc covers local setup, verification, and git conventions.

## Setup

```bash
npm install
cp .env.example .env
```

Fill in `.env` with real values — never commit `.env` or put real secrets in `.env.example`.

```bash
npm run db:generate  # generate Prisma Client
npm run db:push      # sync Prisma schema to PostgreSQL / Supabase
npm run db:seed      # create the initial admin account
npm run dev          # start Next.js dev server
```

To run background jobs locally (deliveries, outbox sweep, R2 → YouTube publishing, Gemini notes):

```bash
npx inngest-cli@latest dev
```

## Before Opening a PR

Run all four checks and confirm zero errors:

```bash
npm run typecheck
npm run lint
npm test
npm run build
```

## Commits & Branches

- **Commits:** Use [Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `refactor:`, `docs:`, `chore:`).
- **Branches:** `<type>/<short-description>`, e.g. `feat/student-playlist`, `fix/queue-redirect`.

## Docs

- Update `AGENTS.md` when adding new modules, commands, or operational rules (preserve the `<!-- BEGIN:nextjs-agent-rules -->` and `<!-- BEGIN:nextjs-agent-upgrade -->` blocks).
- Update `ARCHITECTURE.md` when introducing or renaming core domain models or workflows.
