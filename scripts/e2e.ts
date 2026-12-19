import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";

import { config } from "dotenv";

import { useTemporaryDatabase as createTemporaryDatabase } from "../tests/integration/temporary-database";

// Runs Playwright against the production build and a temporary database on the
// test branch, so nothing is written to the development branch.
config({ path: ".env.local", quiet: true });

async function main() {
  const drop = await createTemporaryDatabase();
  try {
    process.exitCode = await new Promise<number>((resolve) => {
      spawn("npx", ["playwright", "test", ...process.argv.slice(2)], {
        stdio: "inherit",
        env: {
          ...process.env,
          DEMO_MODE: "true",
          // New for each run, and never the ones in .env.local.
          DEMO_ACCESS_CODE: randomBytes(15).toString("base64url"),
          DEMO_SESSION_SECRET: randomBytes(48).toString("base64url"),
        },
      }).on("exit", (code) => resolve(code ?? 1));
    });
  } finally {
    await drop();
  }
}

main().catch((error: unknown) => {
  // The message could contain a host name, so only the kind of error is shown.
  console.error("End-to-end run failed:", error instanceof Error ? error.name : "unknown");
  process.exitCode = 1;
});
