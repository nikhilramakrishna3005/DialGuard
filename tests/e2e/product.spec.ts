import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test } from "@playwright/test";

import { decision, expectDecision, isMobile, ownDay, pickProspect, pickRep, setTime, storedDecisions } from "./support";

async function expectAccessible(page: Page) {
  await page.waitForTimeout(600); // Let colors finish their transition.
  const { violations } = await new AxeBuilder({ page }).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(", ")}`)).toEqual([]);
}

test("opens on an Oklahoma prospect, with the live clock apart from the evaluated time", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1, name: "Marvin Oakes" })).toBeVisible();
  await expect(decision(page)).toContainText("current-time simulation");
  await setTime(page, ownDay(), "20:30");
  await expectDecision(page, "Checks passed");
  await expect(decision(page)).toContainText(/Checked for 8:30 PM, Wed, Jan \d+, their time · simulated time/);
  // Ana is exempt from the Oklahoma hours, so other policies set these.
  await expect(decision(page)).toContainText("Federal and Agency calling hours: 8 AM to 9 PM");
  await expect(decision(page)).toContainText("not a general legal window");
  // The header still shows the live clock, not the chosen day.
  const header = page.getByText(/there now/);
  await expect(header).toContainText("Oklahoma");
  await expect(header).not.toContainText("Jan");
});

test("labels current-time decisions in history", async ({ page }) => {
  await page.goto("/");
  await pickProspect(page, "Stanley Brock");
  await expect(decision(page)).toContainText("Preview · nothing saved");
  await page.getByRole("button", { name: /Simulate call|Save this result/ }).click();
  await expect(decision(page)).toContainText("Saved to history");
  await page.getByRole("link", { name: "History" }).click();
  const row = page.getByRole("list", { name: "Decisions" }).getByRole("listitem").first();
  await expect(row).toContainText("Stanley Brock");
  await expect(row.getByText(/current-time simulation/i).filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByText("Real time")).toHaveCount(0);
});

test("previews an allowed call without saving it, then simulates it", async ({ page }) => {
  await page.goto("/");
  await pickProspect(page, "Marvin Oakes");
  await pickRep(page, "Ana");
  await setTime(page, ownDay(), "20:30");
  await expectDecision(page, "Checks passed");
  await expect(decision(page)).toContainText("Preview · nothing saved");
  await expect(decision(page)).toContainText("isn’t legal clearance");
  const before = await storedDecisions(page, "Marvin Oakes");

  await page.getByRole("button", { name: "Simulate call" }).click();
  await expect(decision(page)).toContainText("Saved to history");
  await expect(decision(page)).toContainText("One simulated attempt was reserved");
  const after = await storedDecisions(page, "Marvin Oakes");
  expect(after.length).toBe(before.length + 1);
  expect(after[0]).toMatchObject({ outcome: "allowed", attemptId: expect.any(String) });
  await expect(page.getByRole("region", { name: "Calls to Marvin" })).toContainText("8:30 PM");
  await expectAccessible(page);
});

test("shows blocked and review outcomes with a reason and a next step", async ({ page }) => {
  await page.goto("/");
  await pickProspect(page, "Marvin Oakes");
  await setTime(page, ownDay(), "20:30");
  await pickRep(page, "Dev");
  await expectDecision(page, "Don’t call");
  await expect(decision(page)).toContainText("outside calling hours");
  await expectAccessible(page);

  await pickRep(page, "Cara");
  await expectDecision(page, "Needs review");
  await expect(decision(page)).toContainText("Ask your manager to confirm the license");
  await expectAccessible(page);

  const before = await storedDecisions(page, "Marvin Oakes");
  await page.getByRole("button", { name: "Save this result" }).click();
  await expect(decision(page)).toContainText("No attempt was used");
  const [latest, ...rest] = await storedDecisions(page, "Marvin Oakes");
  expect(rest.length).toBe(before.length);
  expect(latest).toMatchObject({ outcome: "review_required", attemptId: null });

  // The suggested time is a real preview too, and it passes.
  await page.getByRole("button", { name: "Check again" }).click();
  await page.getByRole("button", { name: "Preview that time" }).click();
  await expectDecision(page, "Checks passed");
});

test("a contact-wide opt-out blocks every rep and number", async ({ page }) => {
  const name = isMobile() ? "Vernon Tate" : "Curtis Lindqvist";
  await page.goto("/");
  await pickProspect(page, name);
  await pickRep(page, "Ana");
  await setTime(page, ownDay(), "10:00");
  await expectDecision(page, "Checks passed");

  await page.getByRole("button", { name: "Record an opt-out" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("radio", { name: /Never call/ })).toBeChecked();
  await expectAccessible(page);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expectDecision(page, "Checks passed");

  await page.getByRole("button", { name: "Record an opt-out" }).click();
  await dialog.getByRole("button", { name: "Save opt-out" }).click();
  await expect(dialog).toBeHidden();
  await expectDecision(page, "Don’t call");
  await expect(page.getByText("Opted out of all calls.")).toBeVisible();

  await pickRep(page, "Ben");
  const numbers = page.getByLabel("Phone number");
  for (const value of await numbers.locator("option").evaluateAll((all) => all.map((o) => (o as HTMLOptionElement).value))) {
    await numbers.selectOption(value);
    await expectDecision(page, "Don’t call");
  }
  await page.getByRole("button", { name: "Save this result" }).click();
  await expect(decision(page)).toContainText("No attempt was used");
  expect((await storedDecisions(page, name))[0]).toMatchObject({ outcome: "blocked", attemptId: null });
});

test("a lost reply can be retried without using two attempts", async ({ page }) => {
  await page.goto("/");
  await pickProspect(page, "Rosa Delmar");
  await setTime(page, ownDay(), "11:00");
  await expectDecision(page, "Checks passed");
  const before = await storedDecisions(page, "Rosa Delmar");

  const keys: string[] = [];
  await page.route("**/api/dial/authorize", async (route) => {
    keys.push(route.request().headers()["idempotency-key"]);
    if (keys.length > 1) return route.continue();
    await route.fetch(); // The server saves it, but the browser never hears.
    await route.abort();
  });
  await page.getByRole("button", { name: "Simulate call" }).click();
  await expect(decision(page)).toContainText("We didn’t get an answer");
  await expect(decision(page)).not.toContainText("Checks passed");
  await expectAccessible(page);
  await decision(page).getByRole("button", { name: "Try again" }).click();
  await expect(decision(page)).toContainText("Saved to history");
  expect(keys).toHaveLength(2);
  expect(keys[1]).toBe(keys[0]);
  expect((await storedDecisions(page, "Rosa Delmar")).length).toBe(before.length + 1);
});

test("a lost reply survives a reload, without a second decision or attempt", async ({ page }) => {
  await page.goto("/");
  await pickProspect(page, "Lorraine Pruitt");
  await setTime(page, ownDay(), "11:30");
  await expectDecision(page, "Checks passed");
  const before = await storedDecisions(page, "Lorraine Pruitt");

  const sent: { key: string; body: string | null }[] = [];
  await page.route("**/api/dial/authorize", async (route) => {
    sent.push({ key: route.request().headers()["idempotency-key"], body: route.request().postData() });
    if (sent.length > 1) return route.continue();
    expect((await route.fetch()).status()).toBe(200); // Saved and committed.
    await route.abort(); // But the browser never hears.
  });
  await page.getByRole("button", { name: "Simulate call" }).click();
  await expect(decision(page)).toContainText("We didn’t get an answer");
  expect((await storedDecisions(page, "Lorraine Pruitt")).length).toBe(before.length + 1);

  await page.reload();
  await expect(page.getByRole("heading", { level: 1, name: "Lorraine Pruitt" })).toBeVisible();
  await expect(decision(page)).toContainText("its result never reached this page");
  await expect(page.getByRole("button", { name: "Simulate call" })).toBeHidden();
  await expectAccessible(page);
  await decision(page).getByRole("button", { name: "Try again" }).click();
  await expect(decision(page)).toContainText("nothing was saved twice");
  expect(sent).toHaveLength(2);
  expect(sent[1]).toEqual(sent[0]);

  const after = await storedDecisions(page, "Lorraine Pruitt");
  expect(after.length).toBe(before.length + 1);
  expect(after.filter((d) => d.attemptId).length).toBe(before.filter((d) => d.attemptId).length + 1);

  // Resolved, so the same call made again is a new request with a new key.
  await page.reload();
  await setTime(page, ownDay(), "11:30");
  await pickProspect(page, "Lorraine Pruitt");
  await expectDecision(page, "Checks passed");
  await page.getByRole("button", { name: "Simulate call" }).click();
  await expect(decision(page)).toContainText("Saved to history");
  expect(sent[2].body).toBe(sent[0].body);
  expect(sent[2].key).not.toBe(sent[0].key);
  expect((await storedDecisions(page, "Lorraine Pruitt")).length).toBe(before.length + 2);
});

test("a failed check never looks like a pass", async ({ page }) => {
  await page.route("**/api/dial/preview", (route) => route.abort());
  await page.goto("/");
  await expect(decision(page)).toContainText("We couldn’t check this call");
  await expect(page.getByRole("button", { name: "Simulate call" })).toBeHidden();
  await page.unroute("**/api/dial/preview");
  await decision(page).getByRole("button", { name: "Try again" }).click();
  await expect(decision(page)).toContainText("Preview · nothing saved");
});

test("scenarios show live previews and open in Dial", async ({ page }) => {
  await page.goto("/scenarios");
  const results = page.getByRole("article");
  const expected: [string, string[]][] = [
    ["Same call, different license", ["Checks passed", "Don’t call"]],
    ["License not confirmed", ["Needs review", "Checks passed"]],
    ["Florida’s evening cutoff", ["Checks passed", "Don’t call"]],
    ["When something is unknown", ["Needs review", "Needs review"]],
    ["One opt-out, every rep", ["Don’t call", "Don’t call"]],
    ["Limits follow the person", ["Don’t call", "Don’t call", "Checks passed"]],
  ];
  for (const [name, outcomes] of expected) {
    await page.getByRole("button", { name }).click();
    await expect(results).toHaveCount(outcomes.length);
    for (const [i, outcome] of outcomes.entries()) await expect(results.nth(i)).toContainText(outcome);
  }
  await expectAccessible(page);
  await results.nth(1).getByRole("button", { name: "Open in Dial" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Walter Finch" })).toBeVisible();
  await expectDecision(page, "Don’t call");
});

test("two simultaneous requests never both get the last attempt", async ({ page }) => {
  await page.goto("/scenarios");
  await page.getByRole("button", { name: "Two reps, one attempt left" }).click();
  const before = await storedDecisions(page, "Peggy Arnault");

  const events: string[] = [];
  page.on("request", (r) => r.url().endsWith("/authorize") && events.push("sent"));
  page.on("response", (r) => r.url().endsWith("/authorize") && events.push("answered"));
  await page.getByRole("button", { name: "Send both calls" }).click();
  await expect(page.getByText("Both requests answered")).toBeVisible();
  // One request uses the first attempt, then two overlap.
  expect(events).toEqual(["sent", "answered", "sent", "sent", "answered", "answered"]);

  const after = await storedDecisions(page, "Peggy Arnault");
  expect(after.length).toBe(before.length + 3);
  const racers = after.slice(0, 2);
  expect(racers.map((d) => d.outcome).sort()).toEqual(["allowed", "blocked"]);
  expect(racers.filter((d) => d.attemptId)).toHaveLength(1);
  const lanes = page.getByRole("group", { name: /’s request/ });
  await expect(lanes.filter({ hasText: "Got the last attempt" })).toHaveCount(1);
  await expect(lanes.filter({ hasText: "Don’t call" })).toHaveCount(1);
  await expectAccessible(page);
});

test("history can be searched, filtered and opened up", async ({ page }) => {
  await page.goto("/history");
  const list = page.getByRole("list", { name: "Decisions" });
  await expect(list.getByText("Peggy Arnault").first()).toBeVisible();
  await page.getByLabel("Search by prospect name").fill("marvin");
  await expect(list.getByText("Peggy Arnault")).toHaveCount(0);
  await page.getByRole("button", { name: "Passed" }).click();
  await expect(list.getByText(/Checks passed · Ana/).first()).toBeVisible();
  await expect(list.getByText(/Needs review/)).toHaveCount(0);

  await list.getByText("Marvin Oakes").first().click();
  const row = list.getByRole("listitem").first();
  await expect(row).toContainText("statutory v4");
  await expect(row).toContainText("Version 0.3.0");
  await expect(row).toContainText("server clock");
  await row.getByText("Oklahoma calling hours", { exact: true }).click();
  await expect(row).toContainText("Active Oklahoma license covers life");
  await expect(row.getByRole("link", { name: /775C/ }).first()).toBeVisible();
  await row.getByText("Technical record").click();
  await expect(row.getByLabel("Snapshot contents")).toContainText('"licensesKnown"');
  await row.getByRole("button", { name: "Policies" }).click();
  await expect(row.getByLabel("Snapshot contents")).toContainText('"OK-HOURS"');
  await expectAccessible(page);

  await page.getByLabel("Search by prospect name").fill("nobody here");
  await expect(page.getByRole("heading", { name: "Nothing matches" })).toBeVisible();
  await page.getByRole("button", { name: "Clear filters" }).click();
  await expect(list.getByText("Peggy Arnault").first()).toBeVisible();
});

test("works from the keyboard", async ({ page }) => {
  await page.goto("/");
  await pickProspect(page, "Rosa Delmar");
  await expect(decision(page)).toContainText("Preview · nothing saved");
  const optOut = page.getByRole("button", { name: "Record an opt-out" });
  await optOut.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(optOut).toBeFocused();
  await page.getByText("How this was decided").locator("xpath=ancestor::summary").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Federal calling hours")).toBeVisible();
});

test("fits every width without sideways scrolling", async ({ page }) => {
  test.skip(isMobile(), "Sets its own widths");
  for (const path of ["/", "/scenarios", "/history"]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    await page.waitForTimeout(1500);
    for (const width of [320, 390, 768, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      const extra = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(extra, `${path} at ${width}px`).toBeLessThanOrEqual(0);
    }
  }
});
