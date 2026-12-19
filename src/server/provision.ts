import { and, count, eq, gt, inArray, isNull, lt, or, sql } from "drizzle-orm";

import { demoWorkspaces, idempotencyKeys, policySets } from "@/db/schema";
import { type Executor, seedAgencyB, seedId, seedOrg } from "@/db/seed";
import { ServiceError, sessionRequired, toServiceError } from "./errors";
import type { Actor } from "./facts";
import { SESSION_DAYS } from "./session";

/**
 * Nothing is ever deleted, so these bound the demo's total storage. A new
 * workspace is about 15 KB and a decision about 10 KB.
 */
export const LIMITS = {
  /** Authorizations and opt-outs in one workspace. */
  writes: 100,
  /** New workspaces in any 24 hours. */
  workspacesPerDay: 30,
  /** Workspaces ever created in this database. */
  workspaces: 200,
};

/**
 * Opens a workspace, creating it the first time. Everything is created in one
 * transaction, so a visitor never gets half a workspace. One lock covers all
 * creation, so repeats find the first result and the limits are exact.
 */
export async function openWorkspace(db: Executor, id: string, limits = LIMITS) {
  try {
    return await db.transaction(async (tx) => {
      await tx.execute(sql`set local lock_timeout = '20s'`);
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended('dialguard:workspaces', 0))`,
      );
      const now = sql`now()`;
      const [existing] = await tx
        .select({
          expiresAt: demoWorkspaces.expiresAt,
          live: sql<boolean>`${demoWorkspaces.expiresAt} > now()`,
        })
        .from(demoWorkspaces)
        .where(eq(demoWorkspaces.id, id));
      if (existing?.live) return { id, expiresAt: existing.expiresAt };
      if (existing) throw sessionRequired();

      const [{ total, recent }] = await tx
        .select({
          total: count(),
          recent: sql<number>`count(*) filter (where ${demoWorkspaces.createdAt} > now() - interval '24 hours')`.mapWith(Number),
        })
        .from(demoWorkspaces);
      if (total >= limits.workspaces) {
        throw new ServiceError(429, "demo_full", "This demo has reached its limit and isn’t taking new visitors");
      }
      if (recent >= limits.workspacesPerDay) {
        throw new ServiceError(429, "demo_busy", "This demo has had a lot of visitors today. Try again tomorrow");
      }
      // Agencies are useless without the shared policies, which the seed adds.
      const shared = await tx
        .select({ id: policySets.id })
        .from(policySets)
        .where(
          and(
            isNull(policySets.orgId),
            eq(policySets.status, "active"),
            inArray(policySets.layer, ["mandatory", "statutory"]),
          ),
        );
      if (shared.length !== 2) {
        throw new ServiceError(503, "demo_not_seeded", "This demo isn’t set up yet");
      }

      const agencyAId = seedId(id, "agency-a");
      const agencyBId = seedId(id, "agency-b");
      await seedOrg(tx, agencyAId);
      await seedAgencyB(tx, agencyBId);
      const [created] = await tx
        .insert(demoWorkspaces)
        .values({
          id,
          agencyAId,
          agencyBId,
          createdAt: now,
          expiresAt: sql`now() + make_interval(days => ${SESSION_DAYS})`,
        })
        .returning();
      return { id, expiresAt: created.expiresAt };
    });
  } catch (error) {
    throw toServiceError(error);
  }
}

/**
 * Uses up one of the workspace's writes before a service runs. It commits on
 * its own, so it adds no lock to the authorization transaction. A retry of a
 * saved authorization is always let through, so its result can still be read.
 */
export async function claimWrite(
  db: Executor,
  { workspaceId, orgId }: Actor & { workspaceId: string },
  idempotencyKey?: string,
  limit = LIMITS.writes,
) {
  const isReplay =
    idempotencyKey === undefined
      ? undefined
      : sql`exists (select 1 from ${idempotencyKeys} where ${idempotencyKeys.orgId} = ${orgId} and ${idempotencyKeys.key} = ${idempotencyKey})`;
  const [claimed] = await db
    .update(demoWorkspaces)
    .set({ writes: sql`${demoWorkspaces.writes} + 1` })
    .where(
      and(
        eq(demoWorkspaces.id, workspaceId),
        gt(demoWorkspaces.expiresAt, sql`now()`),
        or(lt(demoWorkspaces.writes, limit), isReplay),
      ),
    )
    .returning({ id: demoWorkspaces.id });
  if (!claimed) {
    throw new ServiceError(
      429,
      "workspace_full",
      "This demo workspace has reached its limit. You can still preview calls and read history",
    );
  }
}
