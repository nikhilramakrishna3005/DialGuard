# DialGuard

An independent, synthetic-data prototype of an explainable, tenant-aware pre-dial policy engine.
It uses synthetic data and simulated dialing only, and makes no production compliance claims.
The rules are illustrative, are not legal advice, and need review by qualified counsel.

## Status

A finished prototype that has not been deployed. Dialing is simulated. The plan and every later change to it are in `docs/implementation-plan.md`, and the deployment steps are in `docs/deployment.md`.

## Architecture

| Part | Role |
|---|---|
| `src/engine` | Pure, deterministic policy engine. No database, no clock, no AI |
| `src/server` | Session checks, visitor workspaces, and the transactions around the engine |
| `src/app/api` | Thin routes. Each one checks the session itself |
| `src/proxy.ts` | Sends pages without a session to the access-code page |
| `src/components`, `src/ui` | The screens. They show the API's answers and never decide one |
| `src/db`, `drizzle` | Schema, seed and migrations: 14 tables, with triggers that guard history and released policies |

1. "Simulate call" sends the request with a unique key.
2. One transaction locks that key, then the contact. Only then does it read the facts and the active policies.
3. The engine returns `allowed`, `blocked` or `review_required`, with evidence for each rule.
4. The same transaction stores the decision, the exact inputs and policies behind it and, only if allowed, a reserved attempt.

Opt-outs take the same contact lock, so a call and an opt-out for one person can't overlap. Every query is limited to one agency, and composite foreign keys stop rows from linking across agencies.

It runs on Next.js 16 (Node.js runtime), TypeScript, Drizzle and Neon PostgreSQL over WebSockets, which interactive transactions need.

## Setup

1. Run `npm install`.
2. In Neon, create one project with separate `development` and `test` branches. Keep both apart from `production`.
3. Run `cp .env.example .env.local` and fill in the direct (non-pooled) connection strings:
   - `DATABASE_URL`: the `development` branch
   - `TEST_DATABASE_URL`: the `test` branch
   - `DEMO_MODE`: set to `true` to enable the demo. It is off by default, and every API route except `/api/health` then returns 403.
   - `DEMO_ACCESS_CODE`: the code visitors enter, at least 12 characters. Generate one with `openssl rand -base64 15`.
   - `DEMO_SESSION_SECRET`: signs session cookies, at least 32 characters. Generate one with `openssl rand -base64 48`.

   If either of the last two is missing or too short, everything stays closed.
4. Run `npm run db:migrate` and `npm run db:migrate:test` to apply the migrations to each branch.
5. Run `npm run db:seed` to add the demo data to the development branch. It only inserts missing rows, so it is safe to repeat.
6. Run `npm run test:integration` to check the test database.
7. Run `npm run dev` and open `http://localhost:3000` in Chrome, then enter your access code. The session cookie needs HTTPS, and not every browser makes an exception for `localhost`. Safari may not keep you signed in locally.

`.env.local` is ignored by Git. Never commit connection strings.

## Screens

- **Dial** (`/`): set up a call and see the answer as a live preview. "Simulate call" runs the real authorization and reserves a simulated attempt. Opt-outs are recorded here too.
- **Scenarios** (`/scenarios`): ready-made comparisons using the seeded data. All are read-only previews except "Two reps, one attempt left", which sends two authorizations at the same time and saves the results.
- **History** (`/history`): every saved decision, with its checks, sources, versions and stored snapshots.

Simulated calls and opt-outs are saved to your own workspace and can't be undone. An opted-out prospect stays opted out there.

Screenshots are in `docs/screenshots/phase-4-final`. To take new ones in `test-results/screenshots`, run `SCREENSHOTS=1 npm run test:e2e -- screenshots`.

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

## Verified results (2026-12-19)

| Check | Result |
|---|---|
| Lint, typecheck and production build | Passed |
| Unit and component tests | 283 of 283 passed |
| Integration tests on real PostgreSQL | 143 of 143 passed |
| Browser tests, desktop and mobile Chromium | 32 passed, 3 skipped by design |

The skipped tests are the two screenshot runs and a width check that only needs to run once. Not tested: screen readers, Safari, Firefox and a real Vercel deployment.

## API

Every route except `/api/health` and `/api/session` needs the session cookie. Most also need an `x-demo-rep` header, which picks the rep to act as. **The header is not authentication:** it is looked up inside the visitor's own workspace, so an id from anywhere else gives 404. Writes must come from the demo's own pages.

| Route | Purpose |
|---|---|
| `POST /api/session` | Exchange the access code for a session. Needs an `Idempotency-Key` header with a UUID |
| `POST /api/dial/preview` | Estimate an outcome. Writes nothing and never authorizes a call |
| `POST /api/dial/authorize` | Decide, and reserve an attempt if allowed. Needs an `Idempotency-Key` header |
| `POST /api/opt-outs` | Record a contact-wide or number-specific opt-out |
| `GET /api/decisions` | List a contact's decisions, newest first |
| `GET /api/decisions/[id]` | The stored input and policy snapshots for one decision |
| `GET /api/history` | The organization's decisions, with filters and paging |
| `GET /api/contacts`, `GET /api/contacts/[id]` | Prospects, then one prospect's attempts and call requests |
| `GET /api/demo/reps` | The reps in this visitor's two agencies. Needs no `x-demo-rep` |
| `GET /api/health` | Public. Checks the database only for visitors with a session |

A request can set `effectiveAt` to try another time. The result then has `simulatedTime: true` and never clears a call now.

Blocked and review results are HTTP 200, because the request itself succeeded. A 409 with `retryable: true` means nothing was recorded, so send the same request with the same key again. Reusing a key for a different request gives 422. The full contracts are in `docs/implementation-plan.md`.

## Access and visitor workspaces

This protects a small portfolio demo. It is not a user account system.

- **Session:** the access code gives a signed cookie that lasts 7 days. To end every session, change the code or the secret. One session alone can't be ended early.
- **Workspace:** each visitor gets their own copy of both synthetic agencies. Visitors can't see or change each other's data. Refreshing keeps the workspace. Entering again without the cookie starts a new one.
- **Limits** (in `src/server/provision.ts`): 100 calls and opt-outs for each workspace, 30 new workspaces in 24 hours, and 200 in total. Refused and repeated requests can count toward the 100. Anyone with the code can use up the shared 30 and 200, so share it carefully.
- **Retention:** nothing is ever deleted, because decisions and opt-outs are append-only. A workspace closes after 7 days, but its rows stay and count toward the 200. When that limit is reached, the demo stops taking new visitors until it gets a new database branch, or the limit is raised.
- **Wrong codes** are limited to 10 tries in 10 minutes for each address, counted separately in each server process. That slows guessing but doesn't prevent it, so use a long random code.
- **Not limited:** previews and reads by someone who already has a session. Change the code if it spreads too far.

## Deployment

Follow `docs/deployment.md`. There is no local or development exception to the access checks: the same code runs everywhere, and missing settings keep it closed.

## Dependency audit (2026-12-19)

`npm audit --omit=dev` finds nothing, so no known advisory affects the deployed app. The full audit lists 4 moderate entries, all from one advisory, [GHSA-67mh-4wv8-2f99](https://github.com/advisories/GHSA-67mh-4wv8-2f99): esbuild's development server answers requests from any website. The old copy of esbuild comes with `drizzle-kit`, which runs only on a developer's machine to generate and apply migrations. No code in `drizzle-kit` or that package starts the affected server. `npm audit fix --force` would downgrade `drizzle-kit` from 0.31 to 0.18, a breaking change, so it was not applied.

## Legal assumptions and coverage

These rules are one reading of public sources, made for a demo. No lawyer has reviewed them. Sources for each rule are in `docs/implementation-plan.md`.

- **Federal:** only the 8 a.m. to 9 p.m. calling hours are modeled. The federal Do Not Call registry, consent rules for autodialed or prerecorded calls, and everything else are not.
- **Oklahoma:** 8 a.m. to 8 p.m., and 3 calls on one subject in 24 hours. A licensed insurance agent is treated as exempt only with an active license that covers the product.
- **Florida:** the same limits are applied even to licensed agents, because the statute's exemptions are ambiguous. This is a deliberately cautious reading. A flag on the number stands in for the state's no-sales-calls list.
- **Agency rules:** opt-outs always block, whatever else passes. Agency A also limits calls to 2 a day and bans Sunday calls. These are choices, not law.
- **Local time:** it comes from the time zones recorded for the number. If they disagree on a result, the answer is `review_required`.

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

Integration tests run against real Postgres and take about 5 minutes.

The service, API and browser suites need committed data on several connections. Each creates its own database on the test branch, named `dialguard_test_` and a random id, then migrates it, seeds it and drops it at the end. They never drop anything else. An interrupted run can leave one behind, which is safe to delete.

The other suites use the branch's main database, and almost all of those tests roll back. The policy locking test needs two connections, so it commits its setup and leaves one organization named `Test org (lock test)` with one activated policy set on the test branch per run. Activated policies cannot be deleted, by design.

These leftovers are harmless: every run uses new random ids, and no test depends on them being absent. The test branch should not be seeded, because the statutory version test needs to create its own global policies. Do not add truncate or reset steps to remove them. If they ever matter, create a fresh Neon test branch and migrate it.

See `CLAUDE.md` for the permanent project rules.
