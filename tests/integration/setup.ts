import { config } from "dotenv";

import { readDatabaseUrl } from "@/env";

config({ path: ".env.local", quiet: true });

const testUrl = readDatabaseUrl("TEST_DATABASE_URL");
if (testUrl === process.env.DATABASE_URL) {
  throw new Error("TEST_DATABASE_URL must not be the same as DATABASE_URL");
}

// Code under test that calls getDb() gets the test database.
process.env.DATABASE_URL = testUrl;

// Made-up values. Tests never use the ones in .env.local.
process.env.DEMO_ACCESS_CODE = "integration-access-code";
process.env.DEMO_SESSION_SECRET = "integration-session-secret-0123456789";
