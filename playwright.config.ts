import { defineConfig } from "@playwright/test";

// Start with `npm run test:e2e`, which provides a temporary database.
const PORT = 3999;
/** Git-ignored, and useless once the run's database is gone. */
const SESSION_FILE = "test-results/session.json";

export default defineConfig({
  testDir: "tests/e2e",
  // One database is shared, and some tests save decisions.
  workers: 1,
  fullyParallel: false,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: "list",
  use: { baseURL: `http://localhost:${PORT}`, timezoneId: "America/Los_Angeles" },
  projects: [
    // Enters the access code once. The other projects share that workspace.
    { name: "setup", testMatch: "enter.setup.ts" },
    {
      name: "desktop",
      dependencies: ["setup"],
      use: { storageState: SESSION_FILE, viewport: { width: 1440, height: 900 } },
    },
    {
      name: "mobile",
      dependencies: ["setup"],
      use: { storageState: SESSION_FILE, viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 },
    },
  ],
  webServer: {
    command: `npx next start -p ${PORT}`,
    url: `http://localhost:${PORT}/api/health`,
    reuseExistingServer: false,
  },
});
