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
- `npm test`: unit tests, no database
- `npm run test:integration`: requires `TEST_DATABASE_URL`, never uses `DATABASE_URL`
- `npm run db:generate`, `npm run db:migrate`: Drizzle migrations against `DATABASE_URL`
- `npm run db:migrate:test`: the same migrations against `TEST_DATABASE_URL`
- `npm run db:seed`: inserts missing demo data into `DATABASE_URL`; never resets

## Implementation notes

- The plan is `docs/implementation-plan.md`. Its Amendments section overrides the rest of it, and the rules above override both.
- Triggers live in migrations `0001` and `0002` in `drizzle/`, not in `src/db/schema.ts`.
- `opt_outs`, `decisions` and `audit_events` are append-only.
- To change seeded policy rules, publish a new version in `src/db/seed.ts`. Never edit a released version.
- `src/engine` is pure: it may import only luxon, zod and its own files, and never reads the clock. ESLint enforces this.
- State coverage is in `src/engine/coverage.ts`, and call subjects are `subjectSchema` in `src/engine/types.ts`. Validate subjects at the API boundary; never accept free text.
- Bump `ENGINE_VERSION` when a change can alter an evaluation.
- Integration tests leave a small fixture on the test branch (see README). Never add resets.
- Database access goes through `src/db/client.ts` (`drizzle-orm/neon-serverless`, WebSocket Pool). Do not switch to `neon-http`: it has no interactive transactions.
- Cache Components is enabled, so routes must not export `runtime` or `dynamic`. Node.js is the default runtime. Call `await connection()` in handlers that must run per request.
