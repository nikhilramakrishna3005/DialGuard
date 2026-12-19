import { and, eq } from "drizzle-orm";

import { auditEvents, optOuts } from "@/db/schema";
import type { Executor } from "@/db/seed";
import { type Actor, findPhone, lockContact } from "./facts";
import type { OptOutRequest } from "./requests";
import { nextOperation, writeTransaction } from "./transaction";

/** Records an opt-out. Repeating one returns the existing record. */
export function recordOptOut(
  db: Executor,
  { orgId, repId }: Actor,
  request: OptOutRequest,
) {
  const { contactId, scope, source } = request;
  const phoneNumberId =
    request.scope === "number" ? request.phoneNumberId : null;

  return writeTransaction(db, async (tx) => {
    await lockContact(tx, orgId, contactId);
    if (phoneNumberId) await findPhone(tx, orgId, contactId, phoneNumberId);

    const [existing] = await tx
      .select()
      .from(optOuts)
      .where(
        and(
          eq(optOuts.orgId, orgId),
          eq(optOuts.contactId, contactId),
          eq(optOuts.scope, scope),
          phoneNumberId ? eq(optOuts.phoneNumberId, phoneNumberId) : undefined,
        ),
      );
    if (existing) return view(existing, false);

    const { opSeq, processedAt } = await nextOperation(tx, orgId, contactId);
    const [created] = await tx
      .insert(optOuts)
      .values({
        orgId,
        contactId,
        phoneNumberId,
        scope,
        recordedByRepId: repId,
        opSeq,
        processedAt,
        source,
      })
      .returning();
    await tx.insert(auditEvents).values({
      orgId,
      contactId,
      actorRepId: repId,
      type: "opt_out.recorded",
      opSeq,
      processedAt,
      payload: { optOutId: created.id, scope, phoneNumberId, source },
    });
    return view(created, true);
  });
}

const view = (row: typeof optOuts.$inferSelect, created: boolean) => ({
  optOutId: row.id,
  opSeq: row.opSeq,
  processedAt: row.processedAt.toISOString(),
  created,
});
