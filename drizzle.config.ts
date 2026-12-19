import { config } from "dotenv";
import { defineConfig } from "drizzle-kit";

config({ path: ".env.local", quiet: true });

export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema.ts",
  out: "./drizzle",
  // `generate` works offline; commands that connect fail if this is empty.
  dbCredentials: { url: process.env.DATABASE_URL ?? "" },
  strict: true,
});
