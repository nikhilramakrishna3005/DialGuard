import { defineConfig } from "@playwright/test";

// Start with `npm run test:e2e`, which provides a temporary database.
const PORT = 3999;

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
    { name: "desktop", use: { viewport: { width: 1440, height: 900 } } },
    {
      name: "mobile",
      use: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 },
    },
  ],
  webServer: {
    command: `npx next start -p ${PORT}`,
    url: `http://localhost:${PORT}/api/health`,
    reuseExistingServer: false,
  },
});
