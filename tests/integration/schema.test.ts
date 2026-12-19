import { randomUUID } from "node:crypto";

import { eq, sql } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";

import { getDb } from "@/db/client";
import {
  auditEvents,
  callAttempts,
  contacts,
  decisions,
  idempotencyKeys,
  optOuts,
  organizations,
  phoneNumbers,
  policyRules,
  policySets,
  repLicenses,
} from "@/db/schema";
import type { Executor } from "@/db/seed";
import {
  attemptRow,
  createTenant,
  decisionRow,
  expectRejected,
  rolledBack,
  ruleRow,
  type Tenant,
} from "./helpers";

const FOREIGN_KEY = "23503";
const UNIQUE = "23505";
const CHECK = "23514";
const GUARD = "23000"; // raised by our triggers
const LOCK_TIMEOUT = "55P03";

afterAll(() => getDb().$client.end());

describe("tenant isolation", () => {
  it("accepts rows that stay within one tenant", () =>
    rolledBack(async (tx) => {
      const a = await createTenant(tx);
      const attempt = attemptRow(a);
      await tx.insert(callAttempts).values(attempt);
      await tx
        .insert(decisions)
        .values({ ...decisionRow(a), outcome: "allowed", attemptId: attempt.id });
    }));

  it("rejects links to another tenant's contact, rep or number", () =>
    rolledBack(async (tx) => {
      const a = await createTenant(tx);
      const b = await createTenant(tx);
      const reject = (
        constraint: string,
        statement: (tx: Executor) => Promise<unknown>,
      ) => expectRejected(tx, statement, { code: FOREIGN_KEY, constraint });

      await reject("phone_numbers_contact_fk", (t) =>
        t.insert(phoneNumbers).values({
          orgId: a.orgId,
          contactId: b.contactId,
          e164: "+15125550197",
          tzCandidates: ["America/Chicago"],
        }),
      );
      await reject("rep_licenses_rep_fk", (t) =>
        t.insert(repLicenses).values({
          orgId: a.orgId,
          repId: b.repId,
          state: "TX",
          lines: ["life"],
          status: "active",
          expiresOn: "2028-12-31",
        }),
      );
      await reject("call_attempts_contact_fk", (t) =>
        t.insert(callAttempts).values({ ...attemptRow(a), contactId: b.contactId }),
      );
      await reject("call_attempts_rep_fk", (t) =>
        t.insert(callAttempts).values({ ...attemptRow(a), repId: b.repId }),
      );
      await reject("call_attempts_contact_number_fk", (t) =>
        t.insert(callAttempts).values({ ...attemptRow(a), phoneNumberId: b.phoneId }),
      );
      await reject("decisions_contact_fk", (t) =>
        t.insert(decisions).values({ ...decisionRow(a), contactId: b.contactId }),
      );
      await reject("decisions_rep_fk", (t) =>
        t.insert(decisions).values({ ...decisionRow(a), repId: b.repId }),
      );
      await reject("opt_outs_contact_fk", (t) =>
        t.insert(optOuts).values({ ...contactOptOut(a), contactId: b.contactId }),
      );
      await reject("opt_outs_rep_fk", (t) =>
        t.insert(optOuts).values({ ...contactOptOut(a), recordedByRepId: b.repId }),
      );
      const event = {
        orgId: a.orgId,
        actorRepId: a.repId,
        type: "test",
        payload: {},
      };
      await reject("audit_events_contact_fk", (t) =>
        t.insert(auditEvents).values({ ...event, contactId: b.contactId }),
      );
      await reject("audit_events_actor_fk", (t) =>
        t.insert(auditEvents).values({ ...event, actorRepId: b.repId }),
      );

      const decision = decisionRow(b);
      await tx.insert(decisions).values(decision);
      await reject("idempotency_keys_decision_fk", (t) =>
        t.insert(idempotencyKeys).values({
          orgId: a.orgId,
          key: "k",
          requestHash: "h",
          decisionId: decision.id,
        }),
      );
    }));
});

describe("same-contact integrity", () => {
  it("rejects another contact's number within the same tenant", () =>
    rolledBack(async (tx) => {
      const a = await createTenant(tx);
      const phoneNumberId = a.otherPhoneId;
      await expectRejected(
        tx,
        (t) => t.insert(callAttempts).values({ ...attemptRow(a), phoneNumberId }),
        { code: FOREIGN_KEY, constraint: "call_attempts_contact_number_fk" },
      );
      await expectRejected(
        tx,
        (t) => t.insert(decisions).values({ ...decisionRow(a), phoneNumberId }),
        { code: FOREIGN_KEY, constraint: "decisions_contact_number_fk" },
      );
      await expectRejected(
        tx,
        (t) => t.insert(optOuts).values({ ...numberOptOut(a), phoneNumberId }),
        { code: FOREIGN_KEY, constraint: "opt_outs_contact_number_fk" },
      );
    }));

  it("rejects an attempt from another tenant, contact or number", () =>
    rolledBack(async (tx) => {
      const a = await createTenant(tx);
      const b = await createTenant(tx);
      const secondPhoneId = randomUUID();
      await tx.insert(phoneNumbers).values({
        id: secondPhoneId,
        orgId: a.orgId,
        contactId: a.contactId,
        e164: "+15125550197",
        tzCandidates: ["America/Chicago"],
      });
      const otherTenant = attemptRow(b);
      const otherContact = {
        ...attemptRow(a),
        contactId: a.otherContactId,
        phoneNumberId: a.otherPhoneId,
      };
      const otherNumber = { ...attemptRow(a), phoneNumberId: secondPhoneId };
      for (const attempt of [otherTenant, otherContact, otherNumber]) {
        await tx.insert(callAttempts).values(attempt);
        await expectRejected(
          tx,
          (t) =>
            t.insert(decisions).values({
              ...decisionRow(a),
              outcome: "allowed",
              attemptId: attempt.id,
            }),
          { code: FOREIGN_KEY, constraint: "decisions_attempt_fk" },
        );
      }
    }));

  it("lets only one decision use an attempt", () =>
    rolledBack(async (tx) => {
      const a = await createTenant(tx);
      const attempt = attemptRow(a);
      await tx.insert(callAttempts).values(attempt);
      const allowed = (opSeq: number) => ({
        ...decisionRow(a, opSeq),
        outcome: "allowed" as const,
        attemptId: attempt.id,
      });
      await tx.insert(decisions).values(allowed(1));
      await expectRejected(tx, (t) => t.insert(decisions).values(allowed(2)), {
        code: UNIQUE,
        constraint: "decisions_attempt_key",
      });
    }));

  it("won't move a number to another contact once it has history", () =>
    rolledBack(async (tx) => {
      const a = await createTenant(tx);
      await tx.insert(callAttempts).values(attemptRow(a));
      await expectRejected(
        tx,
        (t) =>
          t
            .update(phoneNumbers)
            .set({ contactId: a.otherContactId })
            .where(eq(phoneNumbers.id, a.phoneId)),
        { code: FOREIGN_KEY, constraint: "call_attempts_contact_number_fk" },
      );
    }));
});

describe("decisions and attempts", () => {
  it("ties an attempt to allowed decisions only", () =>
    rolledBack(async (tx) => {
      const a = await createTenant(tx);
      const attempt = attemptRow(a);
      await tx.insert(callAttempts).values(attempt);
      for (const outcome of ["blocked", "review_required"] as const) {
        await expectRejected(
          tx,
          (t) =>
            t
              .insert(decisions)
              .values({ ...decisionRow(a), outcome, attemptId: attempt.id }),
          { code: CHECK, constraint: "decisions_attempt_check" },
        );
      }
      await expectRejected(
        tx,
        (t) => t.insert(decisions).values({ ...decisionRow(a), outcome: "allowed" }),
        { code: CHECK, constraint: "decisions_attempt_check" },
      );
    }));

  it("allows each op_seq once per contact and keeps both clocks", () =>
    rolledBack(async (tx) => {
      const a = await createTenant(tx);
      await tx.insert(decisions).values(decisionRow(a, 1));
      await expectRejected(
        tx,
        (t) => t.insert(decisions).values(decisionRow(a, 1)),
        { code: UNIQUE, constraint: "decisions_contact_op_seq_key" },
      );
      const [row] = await tx
        .select()
        .from(decisions)
        .where(eq(decisions.orgId, a.orgId));
      expect(row.effectiveAt.toISOString()).toBe("2026-12-16T16:00:00.000Z");
      expect(row.processedAt.getTime()).not.toBe(row.effectiveAt.getTime());
    }));
});

describe("opt-out uniqueness", () => {
  it("allows one contact-wide opt-out per contact and one per number", () =>
    rolledBack(async (tx) => {
      const a = await createTenant(tx);
      await tx.insert(optOuts).values(contactOptOut(a, 1));
      // Both scopes can exist side by side.
      await tx.insert(optOuts).values(numberOptOut(a, 2));

      await expectRejected(
        tx,
        (t) => t.insert(optOuts).values(contactOptOut(a, 3)),
        { code: UNIQUE, constraint: "opt_outs_contact_scope_idx" },
      );
      await expectRejected(
        tx,
        (t) => t.insert(optOuts).values(numberOptOut(a, 3)),
        { code: UNIQUE, constraint: "opt_outs_number_scope_idx" },
      );
    }));

  it("requires a number exactly when the scope is number", () =>
    rolledBack(async (tx) => {
      const a = await createTenant(tx);
      const expected = { code: CHECK, constraint: "opt_outs_scope_check" };
      await expectRejected(
        tx,
        (t) =>
          t
            .insert(optOuts)
            .values({ ...contactOptOut(a), phoneNumberId: a.phoneId }),
        expected,
      );
      await expectRejected(
        tx,
        (t) =>
          t.insert(optOuts).values({ ...numberOptOut(a), phoneNumberId: null }),
        expected,
      );
    }));
});

describe("idempotency uniqueness", () => {
  it("rejects a repeated key within a tenant and allows it across tenants", () =>
    rolledBack(async (tx) => {
      const a = await createTenant(tx);
      const b = await createTenant(tx);
      for (const tenant of [a, b]) {
        const decision = { ...decisionRow(tenant), idempotencyKey: "same-key" };
        await tx.insert(decisions).values(decision);
        await tx.insert(idempotencyKeys).values({
          orgId: tenant.orgId,
          key: "same-key",
          requestHash: "hash",
          decisionId: decision.id,
        });
      }

      const second = decisionRow(a, 2);
      await expectRejected(
        tx,
        (t) =>
          t.insert(decisions).values({ ...second, idempotencyKey: "same-key" }),
        { code: UNIQUE, constraint: "decisions_org_idempotency_key" },
      );
      await tx.insert(decisions).values(second);
      await expectRejected(
        tx,
        (t) =>
          t.insert(idempotencyKeys).values({
            orgId: a.orgId,
            key: "same-key",
            requestHash: "another hash",
            decisionId: second.id,
          }),
        { code: UNIQUE, constraint: "idempotency_keys_pkey" },
      );
    }));
});

describe("append-only tables", () => {
  it("rejects update, delete and truncate on decisions, audit events and opt-outs", () =>
    rolledBack(async (tx) => {
      const a = await createTenant(tx);
      await tx.insert(decisions).values(decisionRow(a));
      await tx.insert(auditEvents).values({
        orgId: a.orgId,
        actorRepId: a.repId,
        type: "test",
        payload: {},
      });

      await tx.insert(optOuts).values(contactOptOut(a));

      const guard = (message: RegExp) => ({ code: GUARD, message });
      await expectRejected(
        tx,
        (t) => t.update(decisions).set({ outcome: "review_required" }).where(eq(decisions.orgId, a.orgId)),
        guard(/UPDATE is not allowed on decisions/),
      );
      await expectRejected(
        tx,
        (t) => t.delete(decisions).where(eq(decisions.orgId, a.orgId)),
        guard(/DELETE is not allowed on decisions/),
      );
      await expectRejected(
        tx,
        (t) => t.update(auditEvents).set({ type: "edited" }).where(eq(auditEvents.orgId, a.orgId)),
        guard(/UPDATE is not allowed on audit_events/),
      );
      await expectRejected(
        tx,
        (t) => t.delete(auditEvents).where(eq(auditEvents.orgId, a.orgId)),
        guard(/DELETE is not allowed on audit_events/),
      );
      await expectRejected(
        tx,
        (t) => t.update(optOuts).set({ source: "edited" }).where(eq(optOuts.orgId, a.orgId)),
        guard(/UPDATE is not allowed on opt_outs/),
      );
      await expectRejected(
        tx,
        (t) => t.delete(optOuts).where(eq(optOuts.orgId, a.orgId)),
        guard(/DELETE is not allowed on opt_outs/),
      );
      await expectRejected(
        tx,
        (t) => t.execute(sql`truncate opt_outs`),
        guard(/TRUNCATE is not allowed on opt_outs/),
      );
      expect(await tx.$count(optOuts, eq(optOuts.orgId, a.orgId))).toBe(1);
      for (const table of ["audit_events", "decisions, idempotency_keys", "organizations cascade"]) {
        await expectRejected(
          tx,
          (t) => t.execute(sql.raw(`truncate ${table}`)),
          guard(/TRUNCATE is not allowed on/),
        );
      }
    }));
});

describe("policy lifecycle", () => {
  const createDraft = async (tx: Executor, orgId: string, version = 1) => {
    const [set] = await tx
      .insert(policySets)
      .values({ orgId, layer: "agency", version })
      .returning();
    await tx.insert(policyRules).values(ruleRow(set.id));
    return set.id;
  };
  const setStatus = (
    tx: Executor,
    id: string,
    status: "draft" | "active" | "retired",
  ) =>
    tx.update(policySets).set({ status }).where(eq(policySets.id, id)).returning();

  it("moves draft to active to retired, with server timestamps", () =>
    rolledBack(async (tx) => {
      const { orgId } = await createTenant(tx);
      const id = await createDraft(tx, orgId);
      const [active] = await setStatus(tx, id, "active");
      expect(active.activatedAt).toBeInstanceOf(Date);
      expect(active.retiredAt).toBeNull();
      const [retired] = await setStatus(tx, id, "retired");
      expect(retired.activatedAt).toEqual(active.activatedAt);
      expect(retired.retiredAt).toBeInstanceOf(Date);
    }));

  it("rejects every other transition", () =>
    rolledBack(async (tx) => {
      const { orgId } = await createTenant(tx);
      const id = await createDraft(tx, orgId);
      const reject = (status: "draft" | "active" | "retired") =>
        expectRejected(tx, (t) => setStatus(t, id, status), {
          code: GUARD,
          message: /invalid policy set transition/,
        });

      await reject("retired"); // draft to retired
      await setStatus(tx, id, "active");
      await reject("draft");
      await reject("active");
      await setStatus(tx, id, "retired");
      await reject("draft");
      await reject("active");

      await expectRejected(
        tx,
        (t) =>
          t
            .insert(policySets)
            .values({ orgId, layer: "agency", version: 9, status: "active" }),
        { code: GUARD, message: /must be created as a draft/ },
      );
    }));

  it("keeps rules editable in a draft and frozen afterwards", () =>
    rolledBack(async (tx) => {
      const { orgId } = await createTenant(tx);
      const id = await createDraft(tx, orgId);
      const inSet = eq(policyRules.policySetId, id);
      const insert = (t: Executor) =>
        t.insert(policyRules).values({ ...ruleRow(id), ruleKey: "ADDED" });
      const update = (t: Executor) =>
        t.update(policyRules).set({ citationLabel: "Edited" }).where(inSet);
      const remove = (t: Executor) => t.delete(policyRules).where(inSet);

      await insert(tx);
      await update(tx);
      await tx.delete(policyRules).where(eq(policyRules.ruleKey, "ADDED"));

      for (const status of ["active", "retired"] as const) {
        await setStatus(tx, id, status);
        const frozen = {
          code: GUARD,
          message: new RegExp(`while the set is a draft \\(status: ${status}\\)`),
        };
        await expectRejected(tx, insert, frozen);
        await expectRejected(tx, update, frozen);
        await expectRejected(tx, remove, frozen);
        await expectRejected(
          tx,
          (t) => t.update(policySets).set({ version: 7 }).where(eq(policySets.id, id)),
          { code: GUARD },
        );
        await expectRejected(
          tx,
          (t) => t.delete(policySets).where(eq(policySets.id, id)),
          { code: GUARD, message: /cannot be deleted/ },
        );
      }
    }));

  it("rejects a rule moving from a draft into an active set", () =>
    rolledBack(async (tx) => {
      const { orgId } = await createTenant(tx);
      const active = await createDraft(tx, orgId, 1);
      await setStatus(tx, active, "active");
      const draft = await createDraft(tx, orgId, 2);
      await expectRejected(
        tx,
        (t) =>
          t
            .update(policyRules)
            .set({ policySetId: active, ruleKey: "MOVED" })
            .where(eq(policyRules.policySetId, draft)),
        { code: GUARD, message: /cannot move/ },
      );
    }));

  it("won't activate a set that uses a rule key twice", () =>
    rolledBack(async (tx) => {
      const { orgId } = await createTenant(tx);
      const id = await createDraft(tx, orgId);
      await tx.insert(policyRules).values({
        ...ruleRow(id),
        kind: "frequency_cap",
        params: { max: 3, windowHours: 24, sameSubject: true },
      });
      await expectRejected(tx, (t) => setStatus(t, id, "active"), {
        code: GUARD,
        message: /rule keys must be unique/,
      });
    }));

  it("allows one active set per tenant and layer", () =>
    rolledBack(async (tx) => {
      const { orgId } = await createTenant(tx);
      await setStatus(tx, await createDraft(tx, orgId, 1), "active");
      const next = await createDraft(tx, orgId, 2);
      await expectRejected(tx, (t) => setStatus(t, next, "active"), {
        code: UNIQUE,
        constraint: "policy_sets_one_active_org_idx",
      });
    }));

  it("applies version and active uniqueness to global sets", () =>
    rolledBack(async (tx) => {
      // High versions avoid any global sets already in this database.
      const global = (version: number) => ({
        orgId: null,
        layer: "statutory" as const,
        version,
      });
      const [first] = await tx.insert(policySets).values(global(9001)).returning();
      await expectRejected(tx, (t) => t.insert(policySets).values(global(9001)), {
        code: UNIQUE,
        constraint: "policy_sets_scope_version_key",
      });

      await tx
        .update(policySets)
        .set({ status: "retired" })
        .where(sql`org_id is null and layer = 'statutory' and status = 'active'`);
      await setStatus(tx, first.id, "active");
      const [second] = await tx.insert(policySets).values(global(9002)).returning();
      await expectRejected(tx, (t) => setStatus(t, second.id, "active"), {
        code: UNIQUE,
        constraint: "policy_sets_one_active_global_idx",
      });
    }));

  it("keeps tenants out of the mandatory and statutory layers", () =>
    rolledBack(async (tx) => {
      const { orgId } = await createTenant(tx);
      const expected = { code: CHECK, constraint: "policy_sets_scope_check" };
      await expectRejected(
        tx,
        (t) => t.insert(policySets).values({ orgId, layer: "mandatory", version: 1 }),
        expected,
      );
      await expectRejected(
        tx,
        (t) => t.insert(policySets).values({ orgId: null, layer: "agency", version: 1 }),
        expected,
      );
    }));

  // Two real connections, so the setup must be committed. This leaves one small
  // organization per run, because activated policy sets cannot be deleted.
  it("makes rule edits and activation wait for each other", async () => {
    const db = getDb();
    const orgId = randomUUID();
    await db.insert(organizations).values({ id: orgId, name: "Test org (lock test)" });
    const id = await createDraft(db, orgId);
    const addRule = (t: Executor, ruleKey: string) =>
      t.insert(policyRules).values({ ...ruleRow(id), ruleKey });
    const impatient = sql`set local lock_timeout = '300ms'`;

    // An uncommitted rule edit holds back activation.
    await rolledBack(async (editor) => {
      await addRule(editor, "PENDING-EDIT");
      await rolledBack(async (activator) => {
        await activator.execute(impatient);
        await expectRejected(activator, (t) => setStatus(t, id, "active"), {
          code: LOCK_TIMEOUT,
        });
      });
    });

    // An edit that waits for an uncommitted activation is rejected after it.
    let lateEdit: Promise<void> | undefined;
    await db.transaction(async (activator) => {
      await setStatus(activator, id, "active");
      await rolledBack(async (editor) => {
        await editor.execute(impatient);
        await expectRejected(editor, (t) => addRule(t, "BLOCKED-EDIT"), {
          code: LOCK_TIMEOUT,
        });
      });
      lateEdit = rolledBack((editor) =>
        expectRejected(editor, (t) => addRule(t, "LATE-EDIT"), {
          code: GUARD,
          message: /status: active/,
        }),
      );
      // Give the late edit time to start waiting on the lock.
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    await lateEdit;

    const rules = await db
      .select({ key: policyRules.ruleKey })
      .from(policyRules)
      .where(eq(policyRules.policySetId, id));
    expect(rules).toEqual([{ key: "TEST-WINDOW" }]);
  });
});

it("starts op_seq at zero and returns the next number", () =>
  rolledBack(async (tx) => {
    const a = await createTenant(tx);
    const [row] = await tx
      .update(contacts)
      .set({ opSeq: sql`${contacts.opSeq} + 1` })
      .where(eq(contacts.id, a.contactId))
      .returning();
    expect(row.opSeq).toBe(1);
  }));

function contactOptOut(t: Tenant, opSeq = 1) {
  return {
    orgId: t.orgId,
    contactId: t.contactId,
    phoneNumberId: null as string | null,
    scope: "contact" as "contact" | "number",
    recordedByRepId: t.repId,
    opSeq,
    source: "test",
  };
}

function numberOptOut(t: Tenant, opSeq = 1) {
  return {
    ...contactOptOut(t, opSeq),
    phoneNumberId: t.phoneId as string | null,
    scope: "number" as const,
  };
}
