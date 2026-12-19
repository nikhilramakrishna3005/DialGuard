import { expect, test } from "@playwright/test";

import { decision, enter } from "./support";

test("enter the demo", async ({ page }) => {
  await page.goto("/");
  await enter(page);
  await expect(decision(page)).toContainText("Preview · nothing saved");
  await page.context().storageState({ path: "test-results/session.json" });
});
