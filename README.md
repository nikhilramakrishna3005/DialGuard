# DialGuard

An independent, synthetic-data prototype of an explainable, tenant-aware pre-dial policy engine.
It uses synthetic data and simulated dialing only, and makes no production compliance claims.
The rules are illustrative, are not legal advice, and need review by qualified counsel.

## Status

Phases 0 to 2 are in place: the project foundation, 12 tables with database-level guards and synthetic demo data, and a pure policy engine in `src/engine`. There is no transactional authorization, feature API or user interface yet. The full plan is in `docs/implementation-plan.md`.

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

## Coverage and limits

| Contact's state | What is checked | Best possible outcome |
|---|---|---|
| Oklahoma, Florida | Selected state rules, plus federal and agency rules | `allowed` |
| Texas | Federal and agency rules only; Texas law is not evaluated | `allowed`, with the limitation in the evidence |
| Any other | Not supported | `review_required` |

- Every decision's evidence includes a `COVERAGE` entry that states these limits. `allowed` means the modeled rules passed. It does not mean the call is lawful.
- The Oklahoma and Florida relationship exemptions need a recorded purchase from the same seller before the call. A label alone is not enough. These are illustrative assumptions, not legal findings.
- Call subjects are limited to `final_expense` and `mortgage_protection`, the prototype's own modeled taxonomy. Free text is rejected, so a respelled subject can't avoid a frequency cap.

## Test data on the test branch

Integration tests run against real Postgres. Almost all of them roll back. The policy locking test needs two connections, so it commits its setup and leaves one organization named `Test org (lock test)` with one activated policy set on the test branch per run. Activated policies cannot be deleted, by design.

These leftovers are harmless: every run uses new random ids, and no test depends on them being absent. The test branch should not be seeded, because the statutory version test needs to create its own global policies. Do not add truncate or reset steps to remove them. If they ever matter, create a fresh Neon test branch and migrate it.

See `CLAUDE.md` for the permanent project rules.
