import { and, eq, sql } from "drizzle-orm";

import { contacts } from "@/db/schema";
import type { Executor } from "@/db/seed";
import { toServiceError } from "./errors";

/**
 * Runs one write transaction. Any error rolls back every write. Waiting for a
 * lock is limited to 2 seconds per lock, and a timeout becomes a retryable 409.
 */
export async function writeTransaction<T>(
  db: Executor,
  run: (tx: Executor) => Promise<T>,
): Promise<T> {
  try {
    return await db.transaction(async (tx) => {
      await tx.execute(sql`set local lock_timeout = '2s'`);
      return run(tx);
    });
  } catch (error) {
    throw toServiceError(error);
  }
}

/**
 * The next operation number for a contact, and the database's time for it.
 * Call it only while holding the contact lock.
 */
export async function nextOperation(
  tx: Executor,
  orgId: string,
  contactId: string,
) {
  const [operation] = await tx
    .update(contacts)
    .set({ opSeq: sql`${contacts.opSeq} + 1` })
    .where(and(eq(contacts.orgId, orgId), eq(contacts.id, contactId)))
    .returning({ opSeq: contacts.opSeq, processedAt: databaseTime });
  return operation;
}

export const databaseTime = sql`clock_timestamp()`.mapWith(
  contacts.lastPurchaseAt,
);
