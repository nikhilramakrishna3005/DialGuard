import { sql } from "drizzle-orm";
import { afterAll, expect, it } from "vitest";

import { getDb } from "@/db/client";

afterAll(() => getDb().$client.end());

it("keeps transaction state across separate statements", async () => {
  const db = getDb();
  const value = await db.transaction(async (tx) => {
    await tx.execute(sql`select set_config('dialguard.smoke', 'set', true)`);
    const result = await tx.execute<{ value: string }>(
      sql`select current_setting('dialguard.smoke') as value`,
    );
    return result.rows[0]?.value;
  });
  expect(value).toBe("set");
});
