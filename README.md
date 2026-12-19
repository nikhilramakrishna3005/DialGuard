# DialGuard

An independent, synthetic-data prototype of an explainable, tenant-aware pre-dial policy engine.
It uses synthetic data and simulated dialing only, and makes no production compliance claims.
The rules are illustrative, are not legal advice, and need review by qualified counsel.

## Status

Phase 0 (project foundation) and Phase 1 (database foundation) are in place: 12 tables, database-level guards and synthetic demo data. There is no evaluation engine, feature API or user interface yet. The full plan is in `docs/implementation-plan.md`.

## Setup

1. Run `npm install`.
2. In Neon, create one project with separate `development` and `test` branches. Keep both apart from `production`.
3. Run `cp .env.example .env.local` and fill in the direct (non-pooled) connection strings:
   - `DATABASE_URL`: the `development` branch
   - `TEST_DATABASE_URL`: the `test` branch
4. Run `npm run db:migrate` and `npm run db:migrate:test` to apply the migrations to each branch.
5. Run `npm run db:seed` to add the demo data to the development branch. It only inserts missing rows, so it is safe to repeat.
6. Run `npm run test:integration` to check the test database.
7. Run `npm run dev` and open `http://localhost:3000/api/health`. It returns HTTP 200 with `{"status":"ok","database":"ok"}`, or 503 if the database is unavailable.

`.env.local` is ignored by Git. Never commit connection strings.

## Commands

| Command | Purpose |
|---|---|
| `npm run dev` | Start the development server |
| `npm run lint` | Run ESLint |
| `npm run typecheck` | Generate route types and run TypeScript |
| `npm test` | Run unit tests; no database needed |
| `npm run test:integration` | Run integration tests against `TEST_DATABASE_URL` |
| `npm run build` | Create a production build |
| `npm run db:generate` | Generate a migration from `src/db/schema.ts` |
| `npm run db:migrate` | Apply migrations to `DATABASE_URL` |
| `npm run db:migrate:test` | Apply migrations to `TEST_DATABASE_URL` |
| `npm run db:seed` | Add missing demo data to `DATABASE_URL` |

## Phase 0 verification (2026-12-19)

| Check | Result |
|---|---|
| Development and test use separate, non-production Neon branches | Verified |
| Interactive PostgreSQL transaction on the test branch | 1 of 1 test passed |
| `GET /api/health` against the development branch | HTTP 200 |
| Unit tests | 10 of 10 passed |
| Lint, typecheck and production build | Passed |

Known issue: `npm audit` reported 4 moderate advisories from an old `esbuild` used by `drizzle-kit`, which is a development-only tool.

## Test data on the test branch

Integration tests run against real Postgres. Almost all of them roll back. The policy locking test needs two connections, so it commits its setup and leaves one organization named `Test org (lock test)` with one activated policy set on the test branch per run. Activated policies cannot be deleted, by design.

These leftovers are harmless: every run uses new random ids, and no test depends on an empty database. Do not add truncate or reset steps to remove them. If they ever matter, create a fresh Neon test branch and migrate it.

See `CLAUDE.md` for the permanent project rules.
