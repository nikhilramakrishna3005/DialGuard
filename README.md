# DialGuard

**Before a sales rep dials, DialGuard checks whether the call should go ahead, and shows why.**

### [Open the live demo → dial-guard.vercel.app](https://dial-guard.vercel.app/)

The demo asks for an access code, available on request from the repository owner. Each visitor gets a private workspace with made-up data.

> DialGuard is an independent prototype. It uses synthetic data and simulated dialing only. Its rules are illustrative, not legal advice, and a passing result is not clearance to call anyone.

## Screenshots

**The same call, with different licenses.** At 8:30 PM in Oklahoma, the rep's license decides the answer.

![Two previews of one call side by side: checks pass for a rep with a life license, and the call is blocked for a rep licensed for health only](docs/screenshots/phase-4-final/desktop-scenario-license.png)

**Two reps, one attempt left.** Both press call at the same moment, and only one gets it.

![Two simultaneous requests: one rep gets the last attempt, and the other is told not to call](docs/screenshots/phase-4-final/desktop-scenario-race.png)

| A blocked call, with the reason and the next time to check | A saved decision, with every check behind it |
|---|---|
| ![The Dial screen showing a blocked call](docs/screenshots/release/desktop-dial-blocked.png) | ![The History screen showing one decision and its list of checks](docs/screenshots/phase-4-final/desktop-history-open.png) |

[See all desktop and mobile screenshots](docs/screenshots/phase-4-final)

## Key features

- **Explainable decisions:** every call is `allowed`, `blocked` or `review_required`, with evidence for each rule. Missing or conflicting facts that could change the answer lead to review, never to a guess.
- **Deterministic rules:** the same facts, policies and time always give the same answer. The application uses no AI.
- **Safe under concurrency:** simultaneous requests can't exceed a call limit, and a retry never counts twice, even after a page reload.
- **Opt-outs that hold:** one opt-out covers every rep and, if the person wants, every number. No exemption overrides it.
- **A lasting record:** decisions can't be changed or deleted. Each keeps the exact facts and policy versions behind it.
- **Separate tenants:** every query is limited to one agency, and each demo visitor has their own copy of the data.

## Architecture

```mermaid
flowchart LR
  UI["Screens"] --> API["API routes<br/>session and input checks"]
  API --> TX["Transaction<br/>locks the contact"]
  TX --> ENGINE["Policy engine<br/>pure functions"]
  TX --> DB[("Neon PostgreSQL")]
```

Authorizing a call is one transaction:

1. Lock the request's unique key, then the contact.
2. Read the current facts and active policies.
3. Evaluate them in the engine, which has no database access or clock of its own.
4. Save the decision with its evidence and, only if allowed, reserve a simulated attempt.

| Design choice | Why |
|---|---|
| Lock the contact, not the rep or number | Calls and opt-outs for one person are handled one at a time, whoever is calling |
| Keep the engine free of I/O | Rules can be tested fully, and past decisions can be replayed |
| Version policies and freeze them once active | An old decision can always be traced to the rules it used |
| Enforce tenant links and history in PostgreSQL too | A mistake in application code can't link two agencies or rewrite a decision |
| Check sessions before any query | Missing settings or an invalid session keep the demo closed |

**Stack:** Next.js 16, React 19, TypeScript, Drizzle ORM and Neon PostgreSQL, hosted on Vercel.

## Verified test results

Last full run: December 19, 2026, from a clean install with Node.js 22 and npm 10.

| Check | Result |
|---|---|
| Unit and component tests | 287 of 287 passed |
| Integration tests on real PostgreSQL | 143 of 143 passed |
| Browser tests, desktop and mobile Chromium | 32 passed, 3 skipped by design |
| Lint, type checks and production build | Passed |
| Known vulnerabilities in production dependencies | 0 (`npm audit --omit=dev`) |

These cover simultaneous calls and opt-outs, access across tenants and visitors, forged sessions, lost replies and automated accessibility checks. They ran locally against a Neon test branch. On the live site, only the access protection was checked: pages ask for the code, and the API refuses requests without a session.

## Scope and limitations

- **Rules:** selected Oklahoma and Florida rules, federal calling hours and agency policies. Texas gets only the federal and agency rules, and any other state needs review. The federal Do Not Call registry and autodialer consent rules are not modeled. No lawyer has reviewed the rules.
- **Access:** one shared code protects a small demo. It is not a user account system, and the number of workspaces and saved calls is capped.
- **Not tested:** screen readers, Safari and Firefox.

## Documentation

- [Development and reference](docs/development.md): setup, commands, API, limits and detailed legal assumptions
- [Implementation plan](docs/implementation-plan.md): rules with sources, design decisions and every later change
- [Deployment checklist](docs/deployment.md): GitHub, Neon and Vercel
