# DialGuard

An independent, synthetic-data prototype of an explainable, tenant-aware pre-dial policy engine.
It uses synthetic data and simulated dialing only, and makes no production compliance claims.

## Status

Phase 0 (project foundation) is complete. There are no domain tables, migrations, seed data or product features yet.

## Setup

1. Run `npm install`.
2. In Neon, create one project with separate `development` and `test` branches. Keep both apart from `production`.
3. Run `cp .env.example .env.local` and fill in the direct (non-pooled) connection strings:
   - `DATABASE_URL`: the `development` branch
   - `TEST_DATABASE_URL`: the `test` branch
4. Run `npm run test:integration` to check the test database.
5. Run `npm run dev` and open `http://localhost:3000/api/health`. It returns HTTP 200 with `{"status":"ok","database":"ok"}`, or 503 if the database is unavailable.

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

## Phase 0 verification (2026-12-19)

| Check | Result |
|---|---|
| Development and test use separate, non-production Neon branches | Verified |
| Interactive PostgreSQL transaction on the test branch | 1 of 1 test passed |
| `GET /api/health` against the development branch | HTTP 200 |
| Unit tests | 10 of 10 passed |
| Lint, typecheck and production build | Passed |

Known issue: `npm audit` reported 4 moderate advisories from an old `esbuild` used by `drizzle-kit`, which is a development-only tool.

See `CLAUDE.md` for the permanent project rules.
