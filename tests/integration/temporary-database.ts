import { randomUUID } from "node:crypto";

import { migrate } from "drizzle-orm/neon-serverless/migrator";

import { createDb, getDb } from "@/db/client";
import { seedDemo } from "@/db/seed";
import { readDatabaseUrl } from "@/env";

/**
 * Creates a database on the test branch, migrates it from scratch, seeds it and
 * points getDb() at it. Concurrency tests need committed data on several
 * connections, and the branch's own database must stay unseeded. Call it before
 * anything uses getDb(). The returned function drops this database only.
 */
export async function useTemporaryDatabase(): Promise<() => Promise<void>> {
  const branchUrl = readDatabaseUrl("TEST_DATABASE_URL");
  const name = `dialguard_test_${randomUUID().replaceAll("-", "")}`;
  const onBranch = async (statement: string) => {
    const branch = createDb(branchUrl);
    try {
      await branch.$client.query(statement);
    } finally {
      await branch.$client.end();
    }
  };
  await onBranch(`create database ${name}`);
  const url = new URL(branchUrl);
  url.pathname = `/${name}`;
  process.env.DATABASE_URL = url.href;

  const drop = async () => {
    await getDb().$client.end();
    await onBranch(`drop database ${name} with (force)`);
  };
  try {
    await migrate(getDb(), { migrationsFolder: "drizzle" });
    await seedDemo(getDb());
  } catch (error) {
    await drop();
    throw error;
  }
  return drop;
}
