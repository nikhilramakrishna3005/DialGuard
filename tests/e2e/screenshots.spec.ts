import { expect, type Page, test } from "@playwright/test";

import { decision, expectDecision, isMobile, pickProspect, pickRep, setTime } from "./support";

// Writes to test-results/screenshots, which Git ignores, so the committed images
// never change by accident. Run it alone, because it needs fresh data:
// SCREENSHOTS=1 npm run test:e2e -- screenshots
test.skip(!process.env.SCREENSHOTS, "Set SCREENSHOTS=1 to regenerate");

async function shot(page: Page, name: string, fullPage = true) {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.waitForTimeout(700); // Let animations finish.
  await page.screenshot({ path: `test-results/screenshots/${test.info().project.name}-${name}.png`, fullPage });
}

test("screenshots", async ({ page }) => {
  test.setTimeout(240_000);

  await page.goto("/enter");
  await shot(page, "enter");
  await page.goto("/");
  await expect(decision(page)).toContainText("Preview · nothing saved");
  await shot(page, "dial-now");

  await pickProspect(page, "Marvin Oakes");
  await pickRep(page, "Ana");
  await setTime(page, "2026-12-16", "20:30");
  await expectDecision(page, "Checks passed");
  await shot(page, "dial-passed");
  await page.getByText("How this was decided").click();
  await page.getByText("Oklahoma calling hours", { exact: true }).click();
  await shot(page, "dial-evidence");

  await pickRep(page, "Cara");
  await expectDecision(page, "Needs review");
  await shot(page, "dial-review");

  await pickProspect(page, "Walter Finch");
  await pickRep(page, "Ana");
  await setTime(page, "2026-12-16", "10:00");
  await expectDecision(page, "Don’t call");
  await shot(page, "dial-blocked");

  await pickProspect(page, "Vernon Tate");
  // Each project saves on its own day, because they share a database.
  await setTime(page, isMobile() ? "2026-12-22" : "2026-12-21", "10:00");
  await expectDecision(page, "Checks passed");
  await page.getByRole("button", { name: "Record an opt-out" }).click();
  await shot(page, "opt-out", false);
  await page.keyboard.press("Escape");
  if (isMobile()) {
    await page.getByRole("button", { name: "Change" }).click();
    await shot(page, "prospects", false);
    await page.keyboard.press("Escape");
  }
  await page.getByRole("button", { name: "Simulate call" }).click();
  await expect(decision(page)).toContainText("Saved to history");
  await shot(page, "dial-saved");

  await page.getByRole("link", { name: "Scenarios" }).click();
  for (const [title, name] of [
    ["Same call, different license", "license"],
    ["When something is unknown", "unknown"],
    ["Limits follow the person", "frequency"],
  ]) {
    await page.getByRole("button", { name: title }).click();
    await expect(page.getByRole("button", { name: "Open in Dial" }).first()).toBeVisible();
    await expect(page.getByText("Checking…")).toHaveCount(0);
    await shot(page, `scenario-${name}`);
  }
  await page.getByRole("button", { name: "Two reps, one attempt left" }).click();
  await page.getByRole("button", { name: "Send both calls" }).click();
  await expect(page.getByText("Both requests answered")).toBeVisible();
  await shot(page, "scenario-race");

  await page.getByRole("link", { name: "History" }).click();
  const list = page.getByRole("list", { name: "Decisions" });
  await expect(list).toBeVisible();
  await shot(page, "history");
  await list.getByText("Peggy Arnault").first().click();
  await shot(page, "history-open");
});
