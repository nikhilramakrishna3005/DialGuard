import { config } from "dotenv";
import { defineConfig } from "drizzle-kit";

config({ path: ".env.local", quiet: true });

// `npm run db:migrate:test` sets DB_TARGET=test. Anything unexpected is refused.
const target = process.env.DB_TARGET ?? "development";
if (target !== "development" && target !== "test") {
  throw new Error("DB_TARGET must be development or test");
}
const url =
  target === "test" ? process.env.TEST_DATABASE_URL : process.env.DATABASE_URL;

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  casing: "snake_case",
  // `generate` works offline; commands that connect fail if this is empty.
  dbCredentials: { url: url ?? "" },
  strict: true,
});
