# DialGuard

An independent, synthetic-data prototype of an explainable, tenant-aware pre-dial policy engine.
It uses synthetic data and simulated dialing only, and makes no production compliance claims.
The rules are illustrative, are not legal advice, and need review by qualified counsel.

## Status

Phases 0 to 4 are in place: the project foundation, 13 tables with database-level guards and synthetic demo data, a pure policy engine in `src/engine`, transactional services in `src/server` behind API routes, and the product UI. Dialing is simulated. The full plan is in `docs/implementation-plan.md`.

## Setup

1. Run `npm install`.
2. In Neon, create one project with separate `development` and `test` branches. Keep both apart from `production`.
3. Run `cp .env.example .env.local` and fill in the direct (non-pooled) connection strings:
   - `DATABASE_URL`: the `development` branch
   - `TEST_DATABASE_URL`: the `test` branch
   - `DEMO_MODE`: set to `true` to enable the API. It is off by default, and everything except `/api/health` then returns 403.
4. Run `npm run db:migrate` and `npm run db:migrate:test` to apply the migrations to each branch.
5. Run `npm run db:seed` to add the demo data to the development branch. It only inserts missing rows, so it is safe to repeat.
6. Run `npm run test:integration` to check the test database.
7. Run `npm run dev` and open `http://localhost:3000/api/health`. It returns HTTP 200 with `{"status":"ok","database":"ok"}`, or 503 if the database is unavailable.

`.env.local` is ignored by Git. Never commit connection strings.

## Screens

- **Dial** (`/`): set up a call and see the answer as a live preview. "Simulate call" runs the real authorization and reserves a simulated attempt. Opt-outs are recorded here too.
- **Scenarios** (`/scenarios`): ready-made comparisons using the seeded data. All are read-only previews except "Two reps, one attempt left", which sends two authorizations at the same time and saves the results.
- **History** (`/history`): every saved decision, with its checks, sources, versions and stored snapshots.

Simulated calls and opt-outs are saved to the development branch and can't be undone. An opted-out prospect stays opted out.

Screenshots are in `docs/screenshots/phase-4-final`. To regenerate them, run `SCREENSHOTS=1 npm run test:e2e -- screenshots`.

## Commands

| Command | Purpose |
|---|---|
| `npm run dev` | Start the development server |
| `npm run lint` | Run ESLint |
| `npm run typecheck` | Generate route types and run TypeScript |
| `npm test` | Run unit and component tests; no database needed |
| `npm run test:integration` | Run integration tests against `TEST_DATABASE_URL` |
| `npm run test:e2e` | Build, then run browser tests on a temporary database. Needs `npx playwright install chromium` once |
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

## API

Requests need an `x-demo-rep` header with a rep id. **This is a demo convenience, not authentication:** anyone can send any id. The organization is looked up from the rep. The API works only when `DEMO_MODE=true`.

| Route | Purpose |
|---|---|
| `POST /api/dial/preview` | Estimate an outcome. Writes nothing and never authorizes a call |
| `POST /api/dial/authorize` | Decide, and reserve an attempt if allowed. Needs an `Idempotency-Key` header |
| `POST /api/opt-outs` | Record a contact-wide or number-specific opt-out |
| `GET /api/decisions` | List a contact's decisions, newest first |
| `GET /api/decisions/[id]` | The stored input and policy snapshots for one decision |
| `GET /api/history` | The organization's decisions, with filters and paging |
| `GET /api/contacts`, `GET /api/contacts/[id]` | Prospects, then one prospect's attempts and call requests |
| `GET /api/demo/reps` | The reps a visitor can act as. The only route here that needs no `x-demo-rep` |

A request can set `effectiveAt` to try another time. The result then has `simulatedTime: true` and never clears a call now.

Blocked and review results are HTTP 200, because the request itself succeeded. A 409 with `retryable: true` means nothing was recorded, so send the same request with the same key again. Reusing a key for a different request gives 422. The full contracts are in `docs/implementation-plan.md`.

## Before a public deployment

This project is not ready to be public. Demo mode has no authentication, so anyone who can reach the API can read and change the demo data. These must be in place first:

- **Access protection** for the demo, such as Vercel deployment protection.
- **Visitor isolation**, so one visitor's actions never affect or show up for another.

Never set `DEMO_MODE=true` on an unprotected public deployment.

## Coverage and limits

| Contact's state | What is checked | Best possible outcome |
|---|---|---|
| Oklahoma, Florida | Selected state rules, plus federal and agency rules | `allowed` |
| Texas | Federal and agency rules only; Texas law is not evaluated | `allowed`, with the limitation in the evidence |
| Any other | Not supported | `review_required` |

- Every decision's evidence includes a `COVERAGE` entry that states these limits. `allowed` means the modeled rules passed. It does not mean the call is lawful.
- The Oklahoma and Florida relationship exemptions need a recorded purchase from the same seller before the call. A label alone is not enough. These are illustrative assumptions, not legal findings.
- A call counts as requested only with a recorded request from the same contact to the same seller, covering that number, in the 30 days before the call. An inquiry date or a label is not enough. The 30 days are a conservative prototype policy, not a legal requirement.
- Call subjects are limited to `final_expense` and `mortgage_protection`, the prototype's own modeled taxonomy. Free text is rejected, so a respelled subject can't avoid a frequency cap.

## Test data on the test branch

Integration tests run against real Postgres and take about 3 minutes.

The service, API and browser suites need committed data on several connections. Each creates its own database on the test branch, named `dialguard_test_` and a random id, then migrates it, seeds it and drops it at the end. They never drop anything else. An interrupted run can leave one behind, which is safe to delete.

The other suites use the branch's main database, and almost all of those tests roll back. The policy locking test needs two connections, so it commits its setup and leaves one organization named `Test org (lock test)` with one activated policy set on the test branch per run. Activated policies cannot be deleted, by design.

These leftovers are harmless: every run uses new random ids, and no test depends on them being absent. The test branch should not be seeded, because the statutory version test needs to create its own global policies. Do not add truncate or reset steps to remove them. If they ever matter, create a fresh Neon test branch and migrate it.

See `CLAUDE.md` for the permanent project rules.
