# DialGuard implementation plan

DialGuard is an illustrative prototype that uses synthetic data and simulated dialing. It is not legal advice or a compliance product. Every rule needs review by qualified counsel before any real use.

The [Amendments](#amendments) were agreed after the original plan and take precedence over it.

## Amendments

### A1. FED-HOURS and established business relationships (Phase 2)

Source: 47 CFR 64.1200(f)(5), as cited in the rules table. This is an illustrative reading that requires legal review.

A `solicitation_basis` of `existing_relationship` is only a label. On its own it must never exempt a call from FED-HOURS. The engine must evaluate the recorded dates against `effectiveAt`:

- **Purchase:** `last_purchase_at` is within the 18 months before the call.
- **Inquiry:** `last_inquiry_at` is within the 3 months before the call.

A date qualifies when it is not after `effectiveAt` and not before the start of its period. Use calendar months in the contact's local timezone (Luxon), with the boundary included. If timezone candidates disagree, the result is unknown.

Check these cases in order and use the first that matches:

| Recorded dates | Relationship | FED-HOURS applicability |
|---|---|---|
| The relationship was terminated on or before `effectiveAt` | Ended, whatever the dates say | Applies, unless the call was requested |
| The termination date is in the future | Unknown: the data is invalid | Unknown |
| Either date qualifies | Established | Does not apply |
| Either date is in the future | Unknown: the data is invalid | Unknown |
| Timezone candidates disagree on expiry | Unknown | Unknown |
| A date is missing, and the basis is not `cold` | Unknown: the facts are incomplete | Unknown |
| Anything else, such as expired dates, or no dates on a `cold` contact | Not established | Applies, unless the call was requested |

Unknown applicability follows the normal truth table: a passing check passes, and a failing or unknown check gives `review_required`. Prior express invitation or permission (`requested`) remains a separate exclusion, and it needs its own evidence under [A11](#a11-call-request-evidence-phase-3).

A `cold` basis records that there is no relationship, so missing dates on a cold contact are confirmed absence, not missing evidence. `contacts.relationship_terminated_at` records a termination. After one, no purchase or inquiry qualifies until that date is cleared.

The exemption `federal_established_business_relationship` implements this from statutory v2 onward. Statutory v1, which exempted on the label alone, is retired and unchanged. The engine rejects label-based conditions as malformed.

The tax-exempt nonprofit exemption is out of scope. No nonprofit scenarios, data or rules are modelled.

### A2. Seller opt-outs stay mandatory

OPTOUT-SELLER is evaluated for every call. No relationship, request, license, date or other exemption can remove it, including an established business relationship under A1.

### A3. Opt-outs are append-only

`opt_outs` rejects UPDATE, DELETE and TRUNCATE at database level, like `decisions` and `audit_events`. Revoking an opt-out is out of scope for the MVP.

### A4. FL-CONSERVATIVE is two rules in one group

Where this plan says FL-CONSERVATIVE, the rules are:

| Rule key | Kind | Scenarios |
|---|---|---|
| FL-CONSERVATIVE-HOURS | calling_window | T8, T9, T10, T17 |
| FL-CONSERVATIVE-FREQ | frequency_cap | T11, T12 |

Both have `rule_group` FL-CONSERVATIVE and the same citations and interpretation note. They are in Agency A's agency set v2, which replaces v1. Rule keys must be unique within a set when it is activated.

### A5. Seeding never resets data

The seed only inserts missing rows and publishes new policy versions. It replaces the truncating seed described under Phase 1.

### A6. State business relationships

The federal 18-month and 3-month periods are not applied to Oklahoma or Florida. Each state has its own predicate, and a relationship label alone is never enough. These are illustrative assumptions for the MVP, accepted on review. They are not legal findings about what either statute requires, and they need review by counsel.

The evidence must concern the same seller and predate `effectiveAt`. An organization is the seller, so the facts carry the contact's `orgId`. If it differs from the calling organization, the relationship is unknown and the call can't be allowed.

| Evidence | Oklahoma (§ 775C.5(20)) | Florida (§ 501.059(1)(k)) |
|---|---|---|
| Purchase from the same seller before `effectiveAt`, of any age | Exempt | Exempt |
| Only an inquiry recorded | Unknown | Unknown |
| Purchase at or after `effectiveAt`, or a future termination date | Unknown | Unknown |
| Relationship terminated | Not exempt | Unknown, because the source covers a "prior or existing" relationship |
| No dates, basis `cold` | Not exempt | Not exempt |
| No dates, any other basis | Unknown | Unknown |

### A7. Engine conventions

`src/engine` implements `evaluate(facts, policySnapshot, effectiveAt)`. All inputs are plain JSON, so a stored decision can be replayed.

- **Calling windows:** both ends are inclusive to the second. 20:00:00 passes and 20:00:01 fails. Windows can't cross midnight.
- **Frequency windows:** N elapsed hours, including both ends. An attempt exactly 24 hours old still counts.
- **Daily caps:** from local `startOf('day')` through `effectiveAt`.
- **Attempts:** those after `effectiveAt` are excluded. Those at exactly `effectiveAt` count, so two requests for the same instant can't miss each other.
- **Licenses:** valid through the end of the expiry date in the contact's local time.
- **Timezones:** every candidate must agree, otherwise the answer is unknown. This includes license and relationship expiry.
- **Evidence order:** coverage, mandatory, statutory, agency, then rule key. The first blocking rule supplies the message.
- **nextCheckAt:** the earliest time when every time-based rule that isn't ignored would pass, including rules that pass now. A Sunday block therefore gives Monday 08:00, not midnight. It assumes no new attempts and unchanged facts, looks 31 days ahead, and is never a promise. It is null when an unsupported state, an opt-out, a do-not-call result or invalid input is involved.
- **Invalid input:** malformed facts, rules or policy sets, an invalid timezone, a missing layer, or a duplicate rule key are listed in `problems`. They can never give `allowed`. An opt-out still blocks if the mandatory rule can be read.
- **Call types:** only `commercial_solicitation` is accepted. Other call types need review, so they can't slip past the solicitation rules.

### A8. Coverage

The prototype covers synthetic consumer insurance solicitations. Coverage depends on the contact's state:

| State | Coverage | Result when no rule blocks or needs review |
|---|---|---|
| Oklahoma, Florida | Selected state rules, plus federal and agency rules | `allowed` |
| Texas | Limited demonstration: federal and agency rules only | `allowed`, with evidence that Texas law was not evaluated |
| Any other | Unsupported | `review_required` |

Every evaluation starts its evidence with a `COVERAGE` entry that states the limitation. The engine generates it, so `layer`, `policySetId` and `policyVersion` are null, and it is versioned by `ENGINE_VERSION`. Policy rules can't use that key. No exemption removes it. A blocking rule, such as an opt-out, still gives `blocked` in an unsupported state. `nextCheckAt` is null there, because waiting can't resolve missing coverage.

Even a modeled state has only the rules listed in this plan. `allowed` is never a finding that a call is lawful.

### A9. DST test dates are Sundays

2027-03-14 and 2027-11-07 are Sundays, and Agency A blocks Sunday calls. Where the plan says a call on those dates is allowed, the tests use Agency B's policy, which has no Sunday rule, or check the single rule in question.

### A10. Subject identifiers

The shared `subjectSchema` in `src/engine/types.ts` lists the call subjects: `final_expense` and `mortgage_protection`. This is the prototype's modeled subject taxonomy, taken from the demo fixtures. It is not an industry or legal classification, and it doesn't settle what "same subject" means under any statute.

Frequency caps count attempts by subject, so free text would let a respelled subject avoid them. The engine treats an unknown subject, in the request or in past attempts, as invalid facts. In Phase 3, the dial endpoints must validate `subject` with `subjectSchema` and return 400 for anything else. They must not trim, guess or map free text. Adding a subject is a code change.

### A11. Call request evidence (Phase 3)

A `solicitation_basis` of `requested` is also only a label, and an inquiry date is not a request. FED-HOURS and FL-DNC treat a call as requested only when `call_requests` has a record that:

- belongs to the same seller and contact
- covers this number, or all of the contact's numbers when `phone_number_id` is null
- has a `requested_at` before `effectiveAt` and no more than 30 days earlier, and a source

| Evidence | Call requested? |
|---|---|
| A record that meets every condition | Yes |
| Otherwise, any record dated at or after `effectiveAt` | Unknown |
| Only expired records | No |
| No matching record, basis `requested` or `unknown` | Unknown |
| No matching record, any other basis | No |

**The 30-day period is a conservative prototype policy, not a legal requirement.** The plan's sources give no period. It is 30 periods of 24 hours, including the last instant. It is the rule setting `unlessRequested: { withinDays: 30 }`, so changing it means publishing a new policy version. The evidence for FED-HOURS and FL-DNC carries a note that says this.

A request never overrides an opt-out. The table is append-only, and the MVP deliberately has no endpoint that adds records: seeded synthetic evidence is enough. T7 and T16 have synthetic request records.

| Statutory version | Request condition | Engine |
|---|---|---|
| v1, v2 (retired) | Accepted the label through `excludeBases` | Rejected as malformed. No decision was ever stored under them |
| v3 (retired) | `unlessRequested: true`, no time limit | Still understood, so v3 decisions can be replayed |
| v4 (active) | `unlessRequested: { withinDays: 30 }` | Added in engine 0.3.0 |

`tests/unit/fixtures/engine-0.2.0.json` holds T1 to T20 as engine 0.2.0 decided them under statutory v3. The current engine must reproduce them exactly. Never regenerate that file.

### A12. Transactions and idempotency (Phase 3)

This replaces the step order in the transaction section. Authorize, in one read committed transaction with `lock_timeout` 2 seconds:

1. Take an advisory lock on the tenant and idempotency key. The contact lock alone can't stop one key arriving with two different contacts.
2. Look up the key. The same hash returns the stored decision, and a different one returns 422. Neither needs the contact lock.
3. Lock the contact row, then load the rep, number, facts and active policies. Any record missing from the tenant gives 404.
4. Take the next `op_seq` and `processed_at`. If the request has no `effectiveAt`, use `processed_at`.
5. Evaluate. If allowed, insert the attempt. Insert the decision and the key. Commit.

- **Lock order:** always key, then contact. Opt-outs take only the contact lock, so these operations can't deadlock.
- **Request hash:** an omitted `effectiveAt` is hashed as null, so a later retry still matches. Ids and times are normalized first.
- **Failures:** every write rolls back and the key stays unused, so the same request can be sent again. A lock timeout is a 409 with `retryable: true` and `Retry-After: 1`. The limit is per lock, so a request can wait about 4 seconds in total.
- **Stored decision:** `decisions` also has `message`, `next_check_at` and `problems`, so a retry returns the original answer without evaluating again.
- **Policy problems:** a missing or invalid policy layer is stored as a `review_required` decision with its `problems`.

- **Policy snapshots:** activated rules can't change, and a new version replaces the old one in a single commit. One query picks the active sets, so a snapshot always holds one complete version per layer. A decision keeps the version that was active when it was made.

### A13. Demo mode and simulated time (Phase 3)

- **Fail closed:** the dial, opt-out and decision endpoints return 403 `demo_mode_required` unless `DEMO_MODE` is exactly `true`. This happens before the `x-demo-rep` header or the database is read. `/api/health` is not affected.
- **Simulated time:** a decision made with a caller-chosen `effectiveAt` has `simulatedTime: true` in every response. If it passes, its message says it doesn't authorize a call now. `decisions.time_simulated` stores this, and a check constraint requires an unmarked decision to use the server's time. Its reserved attempt still counts toward limits, which can only make later answers stricter.

**Before any public deployment:** demo mode gives anyone who can reach the API full access to the demo data. It needs access protection, such as Vercel deployment protection, and visitor isolation, so visitors can't see or change each other's data. Both were added in Phase 5; see [A15](#a15-access-visitor-workspaces-and-lasting-retries-phase-5). Never set `DEMO_MODE=true` on an unprotected public deployment.

### A14. Product UI (Phase 4)

This replaces the Phase 4 prompt where they differ.

- **Three screens, not one page with a tab:** Dial, Scenarios and History. Scenarios was added so the main rules can be explored without setting up each call.
- **Wording:** the statuses are "Checks passed", "Don't call" and "Needs review". "Ready to dial" was dropped because it reads as clearance to call. For the same reason, the UI replaces the engine's sentence for a pass with a fixed one that says it isn't legal clearance.
- **Read endpoints added:** `GET /api/demo/reps`, `/api/contacts`, `/api/contacts/[id]`, `/api/history` and `/api/decisions/[id]`. They write nothing, are closed unless demo mode is on, and are limited to the rep's organization. The rep list shows only the first demo agency. `GET /api/decisions` is unchanged.
- **Retries:** the browser keeps one idempotency key per exact call until it gets a definite answer, so retrying after a lost reply can't reserve a second attempt. A15 describes how it is stored.
- **Scenarios state no outcomes:** they hold inputs only, and every result shown comes from the API. The race scenario sends real simultaneous requests on a simulated day with no attempts yet.
- **Simulated times:** a chosen time is the prospect's local time. Attempts after the evaluated time are labeled as not counted, because the engine ignores them.
- **Two clocks:** the prospect header always shows their live local time. The decision panel shows the time that was evaluated, marked as a simulated time or a current-time simulation.
- **Calling hours bar:** it names the configured rules that set the hours for that call, says when a rule may not apply, and states that it is not a general legal window.
- **Browser tests** run the production build against a temporary database on the test branch.

### A15. Access, visitor workspaces and lasting retries (Phase 5)

This replaces the Phase 5 and 6 prompts where they differ, and the statements in A13 that neither protection exists. Policy comparison, the optional Phase 5, was not built.

- **Access code:** `POST /api/session` replaces the planned `POST /api/demo/sandbox`. The cookie is `__Host-` prefixed, HttpOnly, Secure and SameSite=Lax. It holds a workspace id and an expiry, signed with HMAC-SHA256. The access code is part of the signing key.
- **Order of checks:** demo mode, configuration, same origin for writes, session signature and expiry. Only then is the database read, to check that the workspace is live and find the rep inside it. `src/proxy.ts` protects pages, and each API route checks for itself.
- **Fail closed:** a missing or short access code or secret gives 503 everywhere. No setting or environment skips the checks.
- **Workspaces:** `demo_workspaces` (migration `0006`) links a session to its own Agency A and Agency B. Both are created in one transaction, under one lock. The workspace id is derived from the request key, so a repeat finds the same workspace.
- **Write limit:** each write is counted in its own statement before the service runs. The authorization transaction and its locks are unchanged. A retry of a saved authorization is always answered.
- **Retries:** this replaces the note in A14 that a reload forgets the key. The exact request and its key are kept in `sessionStorage` from before sending until the outcome is known. After a reload, Dial reopens that call and offers only a retry. Closing the tab still forgets it.
- **Health:** `/api/health` is public, so it no longer queries the database without a session.

## Scope and legal basis

DialGuard is a deterministic pre-dial policy engine on Next.js, TypeScript and Neon Postgres. For each dial request it returns allowed, blocked or review required, with rule-level evidence. It is a one-day prototype with synthetic data and simulated dialing.

The demo turns on one finding: state calling laws hinge on exemptions and definitions, not on clock times. Oklahoma clearly exempts licensed insurance agents. Florida is genuinely ambiguous: § 501.604 keeps the § 501.616(6) hour and frequency limits for exempt persons, but § 501.616(6) only binds a “commercial telephone seller or salesperson”, and § 501.603 excludes persons exempted by § 501.604 from both terms. A plain hours table can’t represent that, so DialGuard records interpretations as explicit, versioned, cited policy.

| Rule key | Layer | Rule | Applies when | Source |
|---|---|---|---|---|
| OPTOUT-SELLER | Mandatory | No call to a contact (or a specific number) the seller was told not to call | Every state, every rep, every number of the contact; no exemption can remove it | Agency policy; Florida basis [§ 501.059(5)](https://www.flsenate.gov/Laws/Statutes/2026/501.059) |
| FED-HOURS | Statutory | No telephone solicitation before 8 a.m. or after 9 p.m. local | Telephone solicitations to residential subscribers; not with prior express invitation or permission, an established business relationship (purchase within 18 months, inquiry within 3 months), or by a tax-exempt nonprofit | [47 CFR 64.1200(c)(1), (f)(5), (f)(15)](https://www.ecfr.gov/current/title-47/chapter-I/subchapter-B/part-64/subpart-L/section-64.1200) |
| AG-WINDOW | Agency | 8 a.m. to 9 p.m. local for every outbound call | Always; a conservative default, separate from the statute | Agency choice |
| OK-HOURS | Statutory | No commercial solicitation call before 8 a.m. or after 8 p.m. local | Oklahoma contact unless exempt | [15 O.S. § 775C.4](https://www.oklegislature.gov/OK_Statutes/CompleteTitles/os15.pdf?section=15-775C.4) |
| OK-FREQ | Statutory | Max 3 same-subject solicitation calls to a person in 24 hours, from any number | Same as OK-HOURS | 15 O.S. § 775C.4 |
| OK exemptions | Statutory | Licensed insurance agent soliciting within the scope of the license; existing business relationship | Remove OK-HOURS and OK-FREQ | [15 O.S. § 775C.5(8), (20)](https://www.oscn.net/applications/oscn/DeliverDocument.asp?CiteID=492653) |
| FL-CONSERVATIVE | Agency interpretation | 8 a.m. to 8 p.m. local and max 3 same-subject calls per person in 24 hours | Florida contact and a commercial solicitation, applied even to licensed agents; labeled illustrative, pending counsel review | [§ 501.616(6)](https://www.flsenate.gov/Laws/Statutes/2026/501.616), [§ 501.604](https://www.flsenate.gov/Laws/Statutes/2026/501.604), [§ 501.603(2), (11)](https://www.flsenate.gov/Laws/Statutes/2026/501.603) |
| FL-DNC | Statutory | No unsolicited sales call to a number on the state list | Florida contact and the call is unsolicited (not requested, no prior or existing relationship) | § 501.059(4), (1)(k) |
| AG-DAILY | Agency | Max 2 attempts per contact per local day | Tenant setting | Agency choice |
| AG-SUNDAY | Agency | No Sunday calls | Tenant setting | Agency choice |

Exemption scope is checked, not just license possession: the rep must hold an active license whose lines of authority cover the product being sold (for example life for final expense). A license only in another state makes the exemption unknown, not true.

Out of scope: live telephony, full US coverage, federal DNC registry lookups, AI in any decision, real authentication, and an admin UI for editing rules. Every Florida scenario is an illustrative policy interpretation, not a compliance determination.

## Architecture and data model

Three layers: Next.js route handlers (Node runtime) load facts inside a transaction, a pure evaluate() function decides, and Neon stores everything. The engine never touches the database or the clock, so every decision can be replayed from its stored inputs and policy snapshot.

An organization is the seller (the agency) and the tenant. A contact is the person; one contact can have several phone numbers. The contact row is the unit of locking, frequency counting and opt-out, so switching reps or numbers never gets around a limit.

| Table | Key columns | Notes |
|---|---|---|
| organizations | id, name | Tenant and seller |
| reps | id, org_id, name, licenses_known bool | unique (org_id, id) |
| rep_licenses | org_id, rep_id, state, lines text[], status, expires_on | FK (org_id, rep_id); lines e.g. life, health |
| contacts | id, org_id, name, state, solicitation_basis, last_purchase_at, last_inquiry_at, op_seq bigint | unique (org_id, id); basis: requested, existing_relationship, cold, unknown; op_seq orders every operation on this contact |
| phone_numbers | id, org_id, contact_id, e164, tz_candidates text[], on_state_dnc bool null | unique (org_id, e164); FK (org_id, contact_id) |
| policy_sets | id, org_id null, layer, version, status, activated_at, retired_at | layer: mandatory, statutory, agency; status moves draft → active → retired only |
| policy_rules | id, policy_set_id, rule_key, kind, params jsonb, applicability jsonb, interpretation_note, citation_label, citation_url | Insert, update and delete allowed only while the set is a draft |
| opt_outs | id, org_id, contact_id, phone_number_id null, scope, recorded_by_rep_id, op_seq, processed_at, source | scope: contact or number; partial unique indexes per scope; composite FKs |
| call_attempts | id, org_id, rep_id, contact_id, phone_number_id, subject, call_type, product_line, status, op_seq, effective_at, processed_at | reserved and completed both count toward limits |
| decisions | id, org_id, rep_id, contact_id, phone_number_id, op_seq, effective_at, processed_at, outcome, engine_version, policy_snapshot jsonb, input_snapshot jsonb, evidence jsonb, attempt_id null, idempotency_key | Append-only; doubles as the dial audit log |
| idempotency_keys | org_id, key, request_hash, decision_id, created_at | primary key (org_id, key) |
| audit_events | id, org_id, contact_id null, actor_rep_id, type, op_seq null, payload jsonb, processed_at | Append-only; opt-outs, policy activations |

- Tenant integrity in the database: every parent has unique (org_id, id), and every child references it with a composite foreign key, e.g. phone_numbers (org_id, contact_id) → contacts (org_id, id). A row can’t point at another tenant’s contact, rep or number even if app code is wrong.
- Two clocks: effective_at is the time rules are evaluated against (the demo clock or now). processed_at is when the server actually handled it. Ordering uses op_seq, never timestamps.
- Append-only means no UPDATE or DELETE on decisions and audit events, enforced by triggers. It is not tamper-proof against a database owner.
- Not authentication: the x-demo-rep header picks the acting rep for the demo. Row-level security and real auth are the production next steps.

## Policy evaluation semantics

evaluate(facts, policySnapshot, effectiveAt) is a pure function: same inputs, same output, stamped with ENGINE_VERSION. For each rule it answers two questions, whether the rule applies and whether the call passes it, and each answer is true, false or unknown.

Rule kinds and their params:
- opt_out: blocks if a contact-wide opt-out exists, or a number-specific one for this number; mandatory layer, no applicability conditions
- calling_window: local start and end time, e.g. 08:00 to 20:00; end inclusive to the second
- frequency_cap: max calls, rolling window in hours, counted per contact across all their numbers, same subject
- daily_cap: max attempts per contact per local calendar day
- state_dnc: blocks if on_state_dnc is true; unknown if null
- day_restriction: blocked local weekdays

Applicability is a jurisdiction match plus named exemption predicates. insurance_license_in_scope is true when an active license in the contact’s state covers the call’s product line, false when licenses are known and none cover it, and unknown when licenses aren’t known, the product line is missing, or the only covering license is from another state. A rule is exempt if any exemption is true, unknown if none is true but one is unknown, and applies otherwise.

| Applicability ↓ / check → | Pass | Fail | Unknown |
|---|---|---|---|
| Applies | pass | blocked | review |
| Unknown | pass | review | review |
| Exempt or not in jurisdiction | ignored | ignored | ignored |

The outcome is the worst cell across all rules: blocked beats review, review beats allowed.

Review and blocked never reserve an attempt.

Time handling:
- Timezone candidates: run each time check in every timezone in tz_candidates. All pass means pass, all fail means fail, and mixed means unknown, which leads to review.
- Local days: day boundaries come from Luxon startOf('day') in the contact’s zone, so 23- and 25-hour DST days count correctly. With several candidate zones, count in each and treat disagreement as unknown.
- Rolling windows count attempts with effective_at in the previous N hours, across all of the contact’s numbers.

Every rule produces one evidence entry: rule key, layer, policy set and version, applicability with the exemption used, check result, a detail line such as “20:14 in America/Chicago, window 08:00–20:00”, the citation, and any interpretation note (“illustrative; counsel review”).

The rep sees one sentence from the first blocking rule. nextCheckAt is the earliest time every currently failing time-based rule clears; it isn’t a promise, and dialing then still runs a full evaluation. Opt-out and DNC blocks have no nextCheckAt.

Each decision stores the full input_snapshot and policy_snapshot (every rule as evaluated), the engine_version, so replay never depends on current tables.

## Transaction and concurrency strategy

Authorization and opt-out both lock the same canonical row, contacts for (org_id, contact_id), with SELECT … FOR UPDATE. Under that lock each operation takes the next op_seq, so every operation on a person has one defined order across all their numbers and all reps.

Authorize, in one transaction:
1. Resolve the phone number to its contact without a lock (scoped by org_id)
2. BEGIN; SET LOCAL lock_timeout = '2s'; lock the contact row FOR UPDATE; re-check that the number still belongs to the contact
3. Look up the idempotency key: same request hash returns the stored decision with no new op_seq and no new attempt; a different hash returns 422 idempotency_key_reuse
4. UPDATE contacts SET op_seq = op_seq + 1 RETURNING op_seq; set processed_at = clock_timestamp()
5. Load facts after the lock: rep and licenses, opt-outs, the contact’s attempts across all numbers, active policy sets
6. Run evaluate() in memory with no network calls while the lock is held
7. If allowed, insert a reserved call_attempts row; always insert the decisions row and the idempotency_keys row
8. COMMIT; a lock timeout returns 409 and the client retries with the same key

Record opt-out, in one transaction: lock the same contact row, take the next op_seq, insert the opt-out with its scope (on conflict do nothing, so repeats are idempotent), insert an audit event, commit.

Ordering is defined by op_seq: an authorize with a lower op_seq than the opt-out was legal at that moment, and one with a higher op_seq sees the opt-out. Tests assert on op_seq, never on transaction start times.

Decisions:
- Read committed is enough because the row lock serializes writers per contact.
- Reserved attempts count even if the call never connects. A missed count is a possible violation; an extra count only delays a call.
- Driver: @neondatabase/serverless Pool over WebSocket, which Neon’s docs confirm supports interactive transactions, with Drizzle on top. The one-shot HTTP driver can’t hold a lock across steps.
- Preview evaluates without a lock and writes nothing. Only authorize is authoritative.

## API contracts

All bodies are validated with Zod, and unknown fields are rejected. The organization comes from the acting rep and is never accepted from the client. The acting rep comes from an `x-demo-rep` header, which is a demo convenience and not authentication. Every endpoint below returns 403 unless DEMO_MODE=true ([A13](#a13-demo-mode-and-simulated-time-phase-3)), so 403 is not repeated in the table.

| Method and path | Request | Success response | Errors |
|---|---|---|---|
| POST /api/dial/preview | contactId, phoneNumberId, subject, callType, productLine, effectiveAt? | 200 authoritative (always false), simulatedTime, outcome, message, nextCheckAt, effectiveAt, evidence[], problems[]; nothing written | 400, 404 |
| POST /api/dial/authorize | header Idempotency-Key (required); contactId, phoneNumberId, subject, callType, productLine, effectiveAt? | 200 decisionId, opSeq, simulatedTime, outcome, attemptId or null, message, nextCheckAt, effectiveAt, processedAt, evidence[], problems[], replayed (true on an idempotent retry) | 400, 404, 409 lock timeout, 422 idempotency_key_reuse |
| POST /api/opt-outs | contactId, scope (contact or number), phoneNumberId if scope is number, source | 201 optOutId, opSeq, processedAt; 200 with the existing record if already present | 400, 404, 409 |
| GET /api/decisions | contactId, limit (1 to 100, default 20) | 200 decisions ordered by opSeq descending, with evidence, repId, phoneNumberId and engineVersion | 400, 404 |
| POST /api/demo/sandbox | none | 201 a fresh copy of the demo organization for this visitor, set in a cookie | 429 |
| POST /api/policies/compare (optional) | candidatePolicySetId | 200 total, activeAllowed, candidateAllowed, newlyBlocked[], newlyAllowed[], unchanged | 400, 404 |

`subject` must be one of the identifiers in [A10](#a10-subject-identifiers). Anything else is a 400.

The request hash for idempotency covers contactId, phoneNumberId, rep, subject, callType, productLine and effectiveAt.

Evidence entry shape (see [A8](#a8-coverage) for the coverage entry): { ruleKey, layer, policySetId, policyVersion, applicability, exemption?, check, detail, citation: { label, url }, interpretationNote? }.

Errors have the shape { error: { code, message, retryable, issues? } }. A record in another tenant gives the same 404 as one that doesn't exist.

The outcome enum is allowed | blocked | review_required. Blocked and review are still 200s, because the request succeeded and the answer is “no”.

Public demo safety: each visitor writes only to their own sandbox organization, seeded from synthetic data, so one visitor’s clicks never change what another sees. If the sandbox isn’t done in time, turn on Vercel deployment protection instead.

## Acceptance criteria

The project is done when all 17 hold, each backed by a test.

### Rules and applicability

1. A rep with an active Oklahoma life license selling a life product to an Oklahoma contact at 20:30 local is allowed, with OK-HOURS exempt under 15 O.S. § 775C.5(8).
2. The same call from a rep licensed only in Texas is review required: exemption scope unknown.
3. A rep whose licenses are unknown, calling Oklahoma at 14:00 local, is allowed.
4. A rep whose Oklahoma license covers health only, selling life at 20:30, is blocked by OK-HOURS.
5. A Florida commercial solicitation at 20:30 local is blocked by FL-CONSERVATIVE, and the evidence carries the “illustrative; counsel review” note.
6. A call to someone who gave prior express invitation at 21:30 shows FED-HOURS as not applicable and is blocked only by AG-WINDOW.
7. A rule with unknown applicability and an unknown check result yields review required.

### Opt-outs and frequency

8. A contact-wide opt-out recorded by rep A blocks rep B on every number of that contact, in any state, including Texas. A number-specific opt-out blocks only that number.
9. Three same-subject attempts spread across two of a contact’s numbers block the fourth on either number.
10. An opt-out at agency A doesn’t block agency B calling the same person.

### Concurrency and idempotency

11. Two simultaneous authorizes with one attempt left yield exactly one allowed and one blocked, and the attempt count ends at the cap.
12. When an opt-out and an authorize race, no allowed decision has an op_seq higher than the opt-out’s op_seq, across 20 repeated runs.
13. A retry with the same idempotency key and payload returns the same decision id with replayed: true and reserves nothing. The same key with a different payload returns 422.

### Time

14. Timezone candidates that disagree (fail in Eastern, pass in Central) give review required and reserve no attempt.
15. AG-DAILY counts correctly across the 25-hour November day and the 23-hour March day.

### Data integrity and UX

16. The database rejects: rule changes in active or retired policy sets, a retired set moving back to draft, and any row linking one org’s records to another org’s contact, rep or number. Replaying a stored decision from its snapshots with the same engine version reproduces its outcome.
17. The rep screen shows one status, one plain sentence, and the checks list collapsed by default, with no statute text until expanded.

## Test matrix

Unit tests run the pure engine against these scenarios as a table-driven Vitest suite. The same rows seed the demo and feed the optional policy comparison. Product line is life unless noted.

| ID | State | Local time | Rep license | Contact facts | Expected | Deciding rule |
|---|---|---|---|---|---|---|
| T1 | OK | 20:30 | OK, life | cold | Allowed | OK-HOURS exempt, § 775C.5(8) |
| T2 | OK | 20:30 | TX, life only | cold | Review | Exemption scope unknown |
| T3 | OK | 14:00 | Unknown | cold | Allowed | Check passes either way |
| T4 | OK | 20:30 | OK, health only | cold | Blocked | OK-HOURS, out of scope |
| T5 | OK | 20:30 | Unknown | existing relationship | Allowed | Exempt, § 775C.5(20) |
| T6 | OK | 21:30 | OK, life | cold | Blocked | FED-HOURS and AG-WINDOW |
| T7 | OK | 21:30 | OK, life | requested | Blocked | AG-WINDOW only; FED-HOURS not applicable |
| T8 | FL | 20:30 | FL, life | cold | Blocked | FL-CONSERVATIVE (illustrative) |
| T9 | FL | 20:00:00 | FL, life | cold | Allowed | Window end inclusive |
| T10 | FL | 20:00:01 | FL, life | cold | Blocked | FL-CONSERVATIVE |
| T11 | FL | 10:00 | FL, life | 3 same-subject attempts across 2 numbers | Blocked | Person-level frequency |
| T12 | FL | 10:00 | FL, life | 3 attempts, different subject | Allowed | Subject scoping |
| T13 | TX | 10:00 | TX, life | contact-wide opt-out | Blocked | OPTOUT-SELLER |
| T14 | TX | 10:00 | TX, life | opt-out on the contact’s other number | Allowed | Number-specific scope |
| T15 | FL | 10:00 | FL, life | cold, on_state_dnc null | Review | FL-DNC check unknown |
| T16 | FL | 10:00 | FL, life | requested, on_state_dnc true | Allowed | Not unsolicited, § 501.059(1)(k) |
| T17 | FL | 20:30 ET / 19:30 CT | FL, life | two timezone candidates | Review, no attempt | Mixed timezone results |
| T18 | FL | 10:00 | FL, life | basis unknown, on_state_dnc null | Review | Unknown applicability and unknown check |
| T19 | TX | 10:00 Sunday | TX, life | cold | Blocked | AG-SUNDAY |
| T20 | TX | 10:00 | TX, life | 2 attempts today | Blocked | AG-DAILY |

DST unit tests:
- 12:30 UTC on 2027-03-13 is 07:30 EST in New York (blocked); 12:30 UTC on 2027-03-14 is 08:30 EDT (allowed).
- AG-DAILY on 2027-11-07, a 25-hour day: attempts at 00:30 EDT and 23:30 EST count as the same local day, so a third that day is blocked and the first attempt at 00:10 on 2027-11-08 is allowed. Mirror this on 2027-03-14, a 23-hour day.

Integration tests run against a fresh Neon branch with real row locks, not mocks:
- Concurrency: two authorizes via Promise.all with one attempt left, repeated 20 times: exactly one allowed each run.
- Race ordering: an opt-out and an authorize fired together, 20 times: no allowed decision with op_seq above the opt-out’s.
- Idempotency: the same key and payload twice gives one decision and one attempt; the same key with a new payload gives 422.
- Multiple numbers: attempts on two numbers of one contact share one count.
- Tenant integrity: inserting a call attempt with org A and org B’s contact fails on the composite foreign key; agency B isn’t blocked by agency A’s opt-out.
- Policy immutability: inserting, updating or deleting a rule in an active or retired set throws; setting a retired set back to draft throws.
- Replay: re-run evaluate() on 10 stored decisions from their snapshots and compare outcomes.

## Neon workflow

Branching is used where it really helps: running migrations and concurrency tests against real Postgres without touching the demo data. Policy versions live in the product’s own tables, not in branches.
- main: seeded demo data; the Vercel production deploy points here.
- dev: branched from main for local work; reset from main whenever the seed changes.
- test-<run id>: a fresh branch per test run, migrated, used by the integration suite, deleted after. Concurrency tests need a real database with real locks, and a throwaway branch makes that cheap and safe.
- preview per pull request: through the Neon–Vercel integration or Neon’s GitHub Action, so each preview deploy gets its own migrated copy. Do it if setup takes under 20 minutes; otherwise mention it in the README as the next step.

Migrations come from Drizzle (drizzle-kit generate, then migrate), committed to the repo, and run on every new branch before tests.

The README line on Neon: “Branches give each test run its own migrated Postgres, so the concurrency tests run against real row locks.”

## Cursor prompts by phase

Six phases, about 5 hours 20 minutes. Finish and commit each phase before starting the next. Phase 5 is the first thing to cut if time runs short.

| Phase | Time | Done when |
|---|---|---|
| 0. Setup and rules file | 20 min | App runs, Neon connected, Vitest green |
| 1. Schema, migrations, seed | 45 min | Tables on dev branch, seed loads 3 orgs and T1–T20 data; integrity tests pass |
| 2. Pure engine and unit tests | 75 min | T1–T20 and DST tests pass |
| 3. Transactions and integration tests | 60 min | Concurrency, race, isolation, immutability, replay pass on a test branch |
| 4. Rep screen and audit view | 60 min | Criterion 12 met; demo path clickable |
| 5. Policy comparison (optional) | 30 min | Compare endpoint and one panel |
| 6. Deploy and README | 30 min | Live on Vercel, README with non-claims |

### Rules file: paste into .cursorrules first

```text
Project: DialGuard, a deterministic pre-dial policy engine (prototype,
synthetic data only).
Stack: Next.js App Router, TypeScript strict, Drizzle ORM, Neon Postgres via
@neondatabase/serverless Pool over WebSocket (Node runtime; never the edge
runtime or the HTTP driver for transactional routes), Zod, Luxon, Vitest.
Hard rules:
- src/engine is pure: no DB, no Date.now, no I/O. Time comes in as
effectiveAt. Export ENGINE_VERSION.
- No AI or LLM calls anywhere.
- Every query filters by org_id. Child tables reference parents with
composite (org_id, id) foreign keys.
- Dial authorization and opt-out recording lock the contacts row (org_id, id)
with SELECT ... FOR UPDATE in one transaction and take the next
contacts.op_seq. Order by op_seq, never by timestamps.
- Blocked and review_required outcomes never reserve an attempt.
- Policy sets are immutable once active or retired; never write code that
edits their rules.
- Never edit an applied migration; add a new one.
- Small files, typed returns, no any.
- If a test expectation looks wrong, stop and ask. Never loosen a test to
make it pass.
```

### Phase 0: setup

```text
Set up the project: create-next-app with TypeScript, App Router, Tailwind and
a src directory. Install drizzle-orm, drizzle-kit, @neondatabase/serverless,
ws, zod, luxon, @types/luxon, @types/ws, vitest and dotenv. Create
src/db/client.ts exporting a Drizzle instance on a Neon Pool, with
neonConfig.webSocketConstructor = ws for Node. Read DATABASE_URL (dev branch)
and TEST_DATABASE_URL (test branch) from env. Add drizzle.config.ts (schema
src/db/schema.ts, out drizzle/). Add vitest.config.ts with two projects: unit
(src/engine/**) and integration (tests/integration/**, uses
TEST_DATABASE_URL, runs files sequentially). Add npm scripts: dev, test:unit,
test:int, db:generate, db:migrate, db:seed. Add GET /api/health that runs
select 1 through the Pool. Build no features yet. Report the files created
and the commands to run.
```

### Phase 1: schema and seed

```text
Create src/db/schema.ts with Drizzle for: organizations, reps, rep_licenses,
contacts, phone_numbers, policy_sets, policy_rules, opt_outs, call_attempts,
decisions, idempotency_keys, audit_events, using the data model table I'll
paste. Requirements:
1. Every parent table has unique (org_id, id). Every child references its
parents with composite foreign keys (org_id, x_id) -> parent (org_id, id).
2. phone_numbers: unique (org_id, e164); tz_candidates text[] not null;
on_state_dnc boolean nullable.
3. contacts: op_seq bigint not null default 0; solicitation_basis enum
requested | existing_relationship | cold | unknown.
4. opt_outs: scope enum contact | number; check constraint that number scope
requires phone_number_id and contact scope requires it null; partial unique
index (org_id, contact_id) where scope = 'contact'; partial unique index
(org_id, phone_number_id) where scope = 'number'.
5. policy_sets: layer enum mandatory | statutory | agency; status enum draft
| active | retired; org_id null for global sets; unique (org_id, layer,
version) NULLS NOT DISTINCT.
6. policy_rules params and applicability are jsonb with these shapes:
calling_window {start:"08:00", end:"20:00"}; frequency_cap {max:3,
windowHours:24, sameSubject:true}; daily_cap {max:2}; day_restriction
{weekdays:[7]} (Luxon, 7 = Sunday); state_dnc {}; opt_out {}. applicability
{states:["OK"] or "*", callTypes:["commercial_solicitation"]?, excludeBases:
["requested","existing_relationship"]?, exemptions:
["insurance_license_in_scope","existing_relationship"]?}. Plus
interpretation_note text null, citation_label, citation_url.
7. Add a hand-written SQL migration after the generated one, with triggers
that: reject UPDATE and DELETE on decisions and audit_events; reject INSERT,
UPDATE and DELETE on policy_rules unless the parent set's status is draft;
allow policy_sets status changes only draft -> active and active -> retired,
and reject any other column change once a set is not draft.
8. Write src/db/seed.ts with an exported seedOrg(orgId) so the demo sandbox
can reuse it, plus a main that truncates and seeds Agency A and Agency B.
Reps: Ana (active life licenses in OK, FL, TX), Ben (TX life only), Cara
(licenses_known false), Dev (OK health only). Contacts covering scenarios T1-
T20, including one contact with two phone numbers and one with tz_candidates
[America/New_York, America/Chicago]. Global active sets v1: mandatory
(OPTOUT-SELLER) and statutory (FED-HOURS, OK-HOURS, OK-FREQ, FL-DNC). Agency
A active agency set v1 (AG-WINDOW, FL-CONSERVATIVE with interpretation_note
"Illustrative conservative reading; requires counsel review", AG-DAILY, AG-
SUNDAY) and a retired v0. Agency B gets AG-WINDOW only. Use the citations
from the rules table I'll paste.
9. Run db:generate, apply both migrations to the dev branch, run the seed,
then apply the migrations to the test branch. Write
tests/integration/schema.test.ts proving: a call_attempt with org A and org
B's contact is rejected by the foreign key; inserting a rule into an active
set throws; inserting into a retired set throws; retired -> draft throws;
UPDATE on decisions throws; two contact-scope opt-outs for one contact
violate the unique index. Run it and report results.
```

### Phase 2: engine and unit tests

```text
In src/engine implement evaluate(facts, policySnapshot, effectiveAt) exactly
per the semantics I'll paste: the applicability-by-check truth table (blocked
> review_required > allowed); timezone candidates (all pass = pass, all fail
= fail, mixed = unknown); local days via Luxon startOf('day') in each zone so
23- and 25-hour days count correctly; rolling windows by effective_at across
all of the contact's numbers, same subject; opt_out with contact and number
scope; exemption predicates including insurance_license_in_scope (active
license in the contact's state whose lines cover the product line; other-
state-only or unknown licenses = unknown); excludeBases for FED-HOURS and FL-
DNC; nextCheckAt. Export ENGINE_VERSION = "0.1.0". Define facts, rules and
evidence with Zod. Write a table-driven Vitest suite for T1-T20 plus the DST
tests, asserting outcome and deciding rule key. Make all tests pass without
loosening any expectation; if one looks wrong, stop and tell me.
```

### Phase 3: transactions and integration tests

```text
Implement src/server/authorize.ts and src/server/optOut.ts per the
transaction steps I'll paste. authorize: resolve phone to contact (org-
scoped), BEGIN, SET LOCAL lock_timeout '2s', SELECT the contacts row FOR
UPDATE, re-check the number belongs to the contact, check the idempotency key
(sha256 of the canonical payload: same hash returns the stored decision with
replayed true and no writes; different hash throws IdempotencyKeyReuseError),
increment op_seq, set processed_at = clock_timestamp(), load facts, call
evaluate(), insert a reserved call_attempt only if allowed, insert the
decision (policy_snapshot, input_snapshot, engine_version, op_seq,
effective_at, processed_at) and the idempotency row, COMMIT. optOut: same
lock and op_seq, insert with scope ON CONFLICT DO NOTHING, insert an audit
event. Map lock timeout to 409 and key reuse to 422. Add route handlers: POST
/api/dial/preview, POST /api/dial/authorize (Idempotency-Key header
required), POST /api/opt-outs, GET /api/decisions, POST /api/demo/sandbox
(seedOrg with a new org id, stored in a cookie). Integration tests on
TEST_DATABASE_URL: concurrency x20, opt-out race ordering by op_seq x20,
idempotent retry and key reuse, two numbers sharing one count, cross-tenant
opt-out isolation, replay of 10 stored decisions. Run them and report
results.
```

### Phase 4: rep screen and audit view

```text
Build one page: a contact list on the left, and a contact card on the right
that calls /api/dial/preview on open. Show one large status (Ready to dial /
Do not dial / Check needed) in green, red or amber, one plain sentence, and
next allowed time in the contact's local time. A collapsed "Checks" list
shows each rule as Passed / Exempt / Blocked / Unknown with the citation
link. A Dial button calls authorize; a "Customer asked not to be called"
button records an opt-out. A rep switcher in the header sets x-demo-rep. Add
an Audit tab listing decisions newest first with expandable evidence.
Tailwind, clean and simple, no statute text outside the expanded checks.
```

### Phase 5: policy comparison (optional)

```text
Add POST /api/policies/compare: take a draft agency policy set, replay the
seeded scenarios through evaluate() with the active set and with the draft,
and return total, allowed counts for each, newlyBlocked and newlyAllowed
scenario ids with reasons, and unchanged count. Read-only, no writes. Add a
small panel showing the counts and the changed scenarios. Add one test.
```

### Phase 6: deploy and README

```text
Deploy to Vercel with DATABASE_URL pointing at the Neon main branch and
DEMO_MODE=true. Write README.md: the problem in 3 lines, the OK vs FL
exemption example, architecture, decision semantics, concurrency strategy,
how to run tests (Neon test branch), the rules table with citations, and a
Limits section with the non-claims I'll paste. No marketing language.
```

## Demo script and limits

The 90-second demo leads with the exemption contrast.

1. 0–15 s. Federal calling hours are easy. The hard part is which state rules apply to whom.
2. 15–45 s. Same 8:30 p.m. call to Oklahoma. Rep licensed in Oklahoma for life: Ready to dial, exempt under § 775C.5(8). Rep licensed only in Texas: Check needed, because the exemption’s scope can’t be confirmed. Then Florida: Do not dial, under the agency’s conservative reading. Expand the checks and the interpretation note explains that § 501.604 and § 501.603 point in different directions, so it’s flagged for counsel review.
3. 45–65 s. Rep A logs “asked not to be called.” Rep B tries the contact’s other number, in Texas: Do not dial, with who logged it and when. Then the test run: two reps dial at once with one attempt left, and exactly one gets through.
4. 65–80 s. Audit tab: every decision with its operation number, policy version, evidence and citation, replayable from stored snapshots.
5. 80–90 s. No AI in the decision path, on purpose: interpretations are explicit, versioned policy, and decisions are deterministic. Next.js and Neon, with a fresh Neon branch for every test run.

The README’s Limits section says, in these words or close:
- Prototype with synthetic data. Not legal advice and not a compliance product; every rule needs review by counsel.
- Florida scenarios are illustrative policy interpretations, not determinations of what the law requires.
- Covers a few rules in two states plus the federal window. Not complete coverage.
- Dialing is simulated. It doesn’t stop real calls unless wired into a dialer’s authorization path.
- The demo rep header is not authentication, and tenant isolation is enforced by foreign keys and query scoping, not production-grade security.
- Append-only is enforced by database triggers. It is not tamper-proof against a database owner.
- Agency policies are business rules, and they can still carry legal implications.

## Sources

- [47 CFR 64.1200, delivery restrictions (eCFR)](https://www.ecfr.gov/current/title-47/chapter-I/subchapter-B/part-64/subpart-L/section-64.1200)
- [15 O.S. § 775C.4, unlawful calls (Oklahoma Legislature)](https://www.oklegislature.gov/OK_Statutes/CompleteTitles/os15.pdf?section=15-775C.4)
- [15 O.S. § 775C.5, exemptions (OSCN)](https://www.oscn.net/applications/oscn/DeliverDocument.asp?CiteID=492653)
- [Fla. Stat. § 501.059, telephone solicitation](https://www.flsenate.gov/Laws/Statutes/2026/501.059)
- [Fla. Stat. § 501.603, definitions](https://www.flsenate.gov/Laws/Statutes/2026/501.603)
- [Fla. Stat. § 501.604, exemptions](https://www.flsenate.gov/Laws/Statutes/2026/501.604)
- [Fla. Stat. § 501.616, unlawful acts and practices](https://www.flsenate.gov/Laws/Statutes/2026/501.616)
- [Neon serverless driver docs](https://neon.com/docs/serverless/serverless-driver)
