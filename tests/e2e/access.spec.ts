import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

import { decision, enter, expectDecision, isMobile, ownDay, pickProspect, setTime, storedDecisions } from "./support";

// These start without the shared session. Each project uses its own address, so
// the limit on tries applies to it alone.
test.use({
  storageState: { cookies: [], origins: [] },
  extraHTTPHeaders: async ({}, provide, info) => provide({ "x-forwarded-for": info.project.name === "mobile" ? "192.0.2.2" : "192.0.2.1" }),
});

test("needs the access code, and works from the keyboard", async ({ page }) => {
  for (const path of ["/", "/scenarios", "/history"]) {
    await page.goto(path);
    await expect(page).toHaveURL(/\/enter/);
  }
  for (const path of ["demo/reps", "contacts", "history"]) {
    expect((await page.request.get(`/api/${path}`)).status(), path).toBe(401);
  }
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.map((v) => v.id)).toEqual([]);

  const field = await page.getByLabel("Access code").boundingBox();
  expect(field!.height).toBeGreaterThanOrEqual(44);

  // The page came from /history, so that is where the code leads.
  await page.keyboard.press("Tab");
  await expect(page.getByLabel("Access code")).toBeFocused();
  await page.keyboard.type("not-the-right-code");
  await page.keyboard.press("Enter");
  await expect(page.getByRole("alert").filter({ hasText: "That code isn’t right." })).toBeVisible();
  await expect(page.getByLabel("Access code")).toBeFocused();
  expect((await new AxeBuilder({ page }).analyze()).violations.map((v) => v.id)).toEqual([]);

  await page.getByLabel("Access code").fill(process.env.DEMO_ACCESS_CODE!);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/history$/);
  await expect(page.getByRole("heading", { name: "No decisions yet" })).toBeVisible();

  const [cookie] = await page.context().cookies();
  expect(cookie).toMatchObject({ name: "__Host-dialguard_session", httpOnly: true, secure: true, sameSite: "Lax", path: "/" });
});

test("gives each visitor a separate copy that survives a refresh", async ({ page, browser, baseURL }) => {
  const other = await browser.newContext({
    baseURL,
    storageState: { cookies: [], origins: [] },
    extraHTTPHeaders: { "x-forwarded-for": isMobile() ? "192.0.2.4" : "192.0.2.3" },
    viewport: page.viewportSize(),
  });
  const theirs = await other.newPage();
  for (const visitor of [page, theirs]) {
    await visitor.goto("/");
    await enter(visitor);
    await expect(decision(visitor)).toContainText("Preview · nothing saved");
  }

  await pickProspect(page, "Peggy Arnault");
  await setTime(page, ownDay(), "10:00");
  await page.getByRole("button", { name: "Simulate call" }).click();
  await expect(decision(page)).toContainText("Saved to history");
  await page.getByRole("button", { name: "Record an opt-out" }).click();
  await page.getByRole("button", { name: "Save opt-out" }).click();
  await expectDecision(page, "Don’t call");

  await page.reload();
  await pickProspect(page, "Peggy Arnault");
  await expect(page.getByText("Opted out of all calls.")).toBeVisible();
  expect(await storedDecisions(page, "Peggy Arnault")).toHaveLength(1);

  await theirs.reload();
  await pickProspect(theirs, "Peggy Arnault");
  await setTime(theirs, ownDay(), "10:00");
  await expectDecision(theirs, "Checks passed");
  expect(await storedDecisions(theirs, "Peggy Arnault")).toHaveLength(0);

  // A rep id copied from the other visitor is refused.
  const { reps } = await (await theirs.request.get("/api/demo/reps")).json();
  const forged = await page.request.get("/api/history", { headers: { "x-demo-rep": reps[0].id } });
  expect(forged.status()).toBe(404);
  await other.close();
});

test("goes back to the access code when the session ends", async ({ page }) => {
  await page.goto("/");
  await enter(page);
  await expect(decision(page)).toContainText("Preview · nothing saved");
  await page.context().clearCookies();
  // The next check is refused, whatever it was for.
  await page.getByLabel("Time", { exact: true }).selectOption("chosen");
  await expect(page).toHaveURL(/\/enter$/);
});
