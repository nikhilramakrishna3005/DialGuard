import { randomUUID } from "node:crypto";

import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import { afterAll, expect, it } from "vitest";

import { getDb } from "@/db/client";
import * as schema from "@/db/schema";
import { AGENCY_A_ID, AGENCY_B_ID, seedDemo, seedId, seedOrg } from "@/db/seed";
import { countRows, rolledBack, ruleRow } from "./helpers";

afterAll(() => getDb().$client.end());

it("changes nothing when repeated, even after new activity", () =>
  rolledBack(async (tx) => {
    await seedDemo(tx);
    await tx
      .update(schema.contacts)
      .set({ opSeq: sql`${schema.contacts.opSeq} + 5` })
      .where(eq(schema.contacts.orgId, AGENCY_A_ID));
    const before = await countRows(tx);
    const contactsBefore = await tx.select().from(schema.contacts).orderBy(schema.contacts.id);

    await seedDemo(tx);
    expect(await countRows(tx)).toEqual(before);
    expect(
      await tx.select().from(schema.contacts).orderBy(schema.contacts.id),
    ).toEqual(contactsBefore);
  }));

it("seeds the planned policies in the right layers", () =>
  rolledBack(async (tx) => {
    await seedDemo(tx);
    const activeRules = async (orgId: string | null) =>
      (
        await tx
          .select({
            rule: sql<string>`${schema.policySets.layer} || ':' || ${schema.policyRules.ruleKey} || ':' || ${schema.policyRules.kind}`,
          })
          .from(schema.policyRules)
          .innerJoin(
            schema.policySets,
            eq(schema.policyRules.policySetId, schema.policySets.id),
          )
          .where(
            and(
              eq(schema.policySets.status, "active"),
              orgId
                ? eq(schema.policySets.orgId, orgId)
                : isNull(schema.policySets.orgId),
            ),
          )
      )
        .map((row) => row.rule)
        .sort();

    expect(await activeRules(null)).toEqual([
      "mandatory:OPTOUT-SELLER:opt_out",
      "statutory:FED-HOURS:calling_window",
      "statutory:FL-DNC:state_dnc",
      "statutory:OK-FREQ:frequency_cap",
      "statutory:OK-HOURS:calling_window",
    ]);
    expect(await activeRules(AGENCY_A_ID)).toEqual([
      "agency:AG-DAILY:daily_cap",
      "agency:AG-SUNDAY:day_restriction",
      "agency:AG-WINDOW:calling_window",
      "agency:FL-CONSERVATIVE-FREQ:frequency_cap",
      "agency:FL-CONSERVATIVE-HOURS:calling_window",
    ]);
    expect(await activeRules(AGENCY_B_ID)).toEqual([
      "agency:AG-WINDOW:calling_window",
    ]);

    // Only the agency interpretation has a note. Its two rules share their
    // group, note and citation.
    const { ruleKey, ruleGroup, interpretationNote, citationLabel, citationUrl } =
      schema.policyRules;
    const noted = await tx
      .select({ ruleGroup, interpretationNote, citationLabel, citationUrl, keys: sql<string[]>`array_agg(${ruleKey} order by ${ruleKey})` })
      .from(schema.policyRules)
      .innerJoin(schema.policySets, eq(schema.policyRules.policySetId, schema.policySets.id))
      .where(and(eq(schema.policySets.orgId, AGENCY_A_ID), eq(schema.policySets.status, "active"), sql`${interpretationNote} is not null`))
      .groupBy(ruleGroup, interpretationNote, citationLabel, citationUrl);
    expect(noted).toEqual([
      {
        ruleGroup: "FL-CONSERVATIVE",
        interpretationNote: "Illustrative conservative reading; requires counsel review",
        citationLabel: "Fla. Stat. § 501.616(6), § 501.604, § 501.603(2), (11)",
        citationUrl: "https://www.flsenate.gov/Laws/Statutes/2026/501.616",
        keys: ["FL-CONSERVATIVE-FREQ", "FL-CONSERVATIVE-HOURS"],
      },
    ]);
  }));

it("replaces an older active version without changing its rules", () =>
  rolledBack(async (tx) => {
    const orgId = randomUUID();
    await tx.insert(schema.organizations).values({ id: orgId, name: "Older org" });
    // The history an org seeded before v2 has: v0 retired, then v1 active.
    const activate = async (version: number) => {
      const [set] = await tx
        .insert(schema.policySets)
        .values({ orgId, layer: "agency", version })
        .returning();
      await tx.insert(schema.policyRules).values(ruleRow(set.id));
      await tx
        .update(schema.policySets)
        .set({ status: "active" })
        .where(eq(schema.policySets.id, set.id));
      return set;
    };
    const v0 = await activate(0);
    await tx
      .update(schema.policySets)
      .set({ status: "retired" })
      .where(eq(schema.policySets.id, v0.id));
    const v1 = await activate(1);
    const v1Rules = () =>
      tx.select().from(schema.policyRules).where(eq(schema.policyRules.policySetId, v1.id));
    const before = await v1Rules();

    await seedOrg(tx, orgId);
    const versions = await tx
      .select({ version: schema.policySets.version, status: schema.policySets.status })
      .from(schema.policySets)
      .where(eq(schema.policySets.orgId, orgId))
      .orderBy(schema.policySets.version);
    expect(versions).toEqual([
      { version: 0, status: "retired" },
      { version: 1, status: "retired" },
      { version: 2, status: "active" },
    ]);
    expect(await v1Rules()).toEqual(before);
  }));

it("replaces statutory v1 to v3 with v4 and keeps them as they were", () =>
  rolledBack(async (tx) => {
    const isStatutory = eq(schema.policySets.layer, "statutory");
    expect(await tx.$count(schema.policySets, isStatutory)).toBe(0);
    // The history a database seeded with each earlier version has.
    const ids: string[] = [];
    for (const version of [1, 2, 3]) {
      const [set] = await tx
        .insert(schema.policySets)
        .values({ orgId: null, layer: "statutory", version })
        .returning();
      ids.push(set.id);
      await tx.insert(schema.policyRules).values(ruleRow(set.id));
      const move = (status: "active" | "retired") =>
        tx.update(schema.policySets).set({ status }).where(eq(schema.policySets.id, set.id));
      await move("active");
      if (version < 3) await move("retired");
    }
    const oldRules = () =>
      tx
        .select()
        .from(schema.policyRules)
        .where(inArray(schema.policyRules.policySetId, ids))
        .orderBy(schema.policyRules.id);
    const before = await oldRules();
    expect(before).toHaveLength(3);

    await seedDemo(tx);
    expect(
      await tx
        .select({ version: schema.policySets.version, status: schema.policySets.status })
        .from(schema.policySets)
        .where(isStatutory)
        .orderBy(schema.policySets.version),
    ).toEqual([
      { version: 1, status: "retired" },
      { version: 2, status: "retired" },
      { version: 3, status: "retired" },
      { version: 4, status: "active" },
    ]);
    expect(await oldRules()).toEqual(before);
  }));

it("adds call requests to contacts seeded before they existed", () =>
  rolledBack(async (tx) => {
    const orgId = randomUUID();
    await tx.insert(schema.organizations).values({ id: orgId, name: "Older org" });
    const contactId = seedId(orgId, "contact", "okRequested");
    await tx
      .insert(schema.contacts)
      .values({ id: contactId, orgId, name: "Older contact", state: "OK", solicitationBasis: "requested", opSeq: 7 });
    await seedOrg(tx, orgId);
    await seedOrg(tx, orgId);
    const rows = await tx
      .select()
      .from(schema.callRequests)
      .where(eq(schema.callRequests.contactId, contactId));
    expect(rows).toMatchObject([{ orgId, phoneNumberId: null, source: "web_form" }]);
    const [contact] = await tx.select().from(schema.contacts).where(eq(schema.contacts.id, contactId));
    expect(contact.opSeq).toBe(7);
  }));

it("seeds a third, independent organization for a sandbox", () =>
  rolledBack(async (tx) => {
    await seedDemo(tx);
    const sandboxId = randomUUID();
    await seedOrg(tx, sandboxId, "Sandbox");
    const contactsIn = (orgId: string) =>
      tx.$count(schema.contacts, eq(schema.contacts.orgId, orgId));
    expect(await contactsIn(sandboxId)).toBe(await contactsIn(AGENCY_A_ID));
  }));

it("shares a phone number across agencies without sharing the opt-out", () =>
  rolledBack(async (tx) => {
    await seedDemo(tx);
    const rows = await tx
      .select({ orgId: schema.phoneNumbers.orgId })
      .from(schema.phoneNumbers)
      .where(eq(schema.phoneNumbers.e164, "+15125550101"));
    expect(rows.map((r) => r.orgId)).toEqual(
      expect.arrayContaining([AGENCY_A_ID, AGENCY_B_ID]),
    );
    expect(
      await tx.$count(schema.optOuts, eq(schema.optOuts.orgId, AGENCY_B_ID)),
    ).toBe(0);
  }));
