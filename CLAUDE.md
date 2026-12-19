# DialGuard

An independent, synthetic-data prototype of an explainable, tenant-aware pre-dial policy engine.

@AGENTS.md

## Permanent project rules

- Synthetic data and simulated dialing only. No production compliance claims.
- Pure deterministic policy engine; no AI or LLM calls in the application.
- Next.js Node runtime and Neon PostgreSQL with an interactive transaction-capable driver.
- Tenant-scoped queries and composite foreign keys.
- Contact-level transactional locking for authorization and opt-outs.
- Immutable activated and retired policies.
- Blocked and review_required decisions never reserve attempts.
- Never edit applied migrations or weaken tests to make them pass.
- Never expose credentials, modify unrelated projects or deploy without approval.

## Commands

- `npm run lint`, `npm run typecheck`, `npm run build`
- `npm test`: unit and component tests, no database
- `npm run test:integration`: requires `TEST_DATABASE_URL`, never uses `DATABASE_URL`
- `npm run test:e2e`: builds, then runs Playwright on a temporary database on the test branch
- `npm run db:generate`, `npm run db:migrate`: Drizzle migrations against `DATABASE_URL`
- `npm run db:migrate:test`: the same migrations against `TEST_DATABASE_URL`
- `npm run db:seed`: inserts missing demo data into `DATABASE_URL`; never resets

## Implementation notes

- The plan is `docs/implementation-plan.md`. Its Amendments section overrides the rest of it, and the rules above override both.
- Triggers live in migrations `0001`, `0002` and `0004` in `drizzle/`, not in `src/db/schema.ts`.
- `opt_outs`, `call_requests`, `decisions` and `audit_events` are append-only.
- To change seeded policy rules, publish a new version in `src/db/seed.ts`. Never edit a released version.
- `src/engine` is pure: it may import only luxon, zod and its own files, and never reads the clock. ESLint enforces this.
- State coverage is in `src/engine/coverage.ts`, and call subjects are `subjectSchema` in `src/engine/types.ts`. Validate subjects at the API boundary; never accept free text.
- Bump `ENGINE_VERSION` when a change can alter an evaluation.
- Services are in `src/server`. Writes take the idempotency key lock, then the contact row lock. Keep that order, and read facts only after the contact lock.
- Business endpoints go through `handle()` in `src/server/http.ts` (or `handleSession()` when no rep is needed). Both check demo mode, configuration, origin and the signed session before any query. Never bypass them, and never add an environment exception. List new routes in `tests/integration/security.test.ts`.
- The engine must keep replaying `tests/unit/fixtures/engine-0.2.0.json`. Never regenerate that file.
- `x-demo-rep` is not authentication. Look the rep up inside the session's workspace, and derive the organization from it; never accept one from the client.
- Pages belong in `src/app/(demo)`. `src/proxy.ts` closes every page except `/enter`.
- Call `claimWrite()` before any service that writes. Workspaces are never deleted or reset; `LIMITS` in `src/server/provision.ts` bounds storage.
- Tests that need committed data use `useTemporaryDatabase()`, which creates and drops its own database on the test branch.
- Integration tests leave a small fixture on the test branch (see `docs/development.md`). Never add resets.
- Database access goes through `src/db/client.ts` (`drizzle-orm/neon-serverless`, WebSocket Pool). Do not switch to `neon-http`: it has no interactive transactions.
- The UI is in `src/components` and `src/ui`. It imports only types from `src/server`, and calls the API through `src/ui/api.ts`.
- The UI never decides, predicts or hardcodes an outcome. `src/ui/scenarios.ts` holds inputs only.
- Never word a pass as permission to call. `explanation()` in `src/ui/explain.ts` sets the wording.
- `src/ui/explain.ts` reads calling hours from evidence text, so update it with any change to that wording in the engine.
- Keep one idempotency key per authorization intent until a definite answer. `src/ui/pending.ts` stores it before sending.
- Cache Components is enabled, so routes must not export `runtime` or `dynamic`. Node.js is the default runtime. Call `await connection()` in handlers that must run per request.
