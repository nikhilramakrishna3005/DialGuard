import { expect, type Page, test } from "@playwright/test";

export const isMobile = () => test.info().project.name === "mobile";
/** Each project gets its own simulated day, because they share a database. */
export const ownDay = () => (isMobile() ? "2027-01-13" : "2027-01-06");

export const decision = (page: Page) => page.getByRole("region", { name: "Decision" });
export const expectDecision = (page: Page, headline: string) =>
  expect(decision(page).getByRole("heading", { name: headline })).toBeVisible();

export async function pickProspect(page: Page, name: string) {
  if (isMobile()) await page.getByRole("button", { name: "Change" }).click();
  await page.getByRole("button", { name }).click();
  await expect(page.getByRole("heading", { level: 1, name })).toBeVisible();
}

export const pickRep = (page: Page, name: string) =>
  page.getByRole("form").getByLabel("Representative").selectOption({ label: name });

export async function setTime(page: Page, date: string, time: string) {
  await page.getByLabel("Time", { exact: true }).selectOption("chosen");
  await page.getByLabel("Simulated date").fill(date);
  await page.getByLabel(/Simulated time/).fill(time);
}

/** Enters the access code, as a new visitor would. */
export async function enter(page: Page, code = process.env.DEMO_ACCESS_CODE!) {
  await page.getByLabel("Access code").fill(code);
  await page.getByRole("button", { name: "Enter" }).click();
}

/** What the server has really stored, read from its own API. */
export async function storedDecisions(page: Page, name: string) {
  const { reps } = await (await page.request.get("/api/demo/reps")).json();
  const response = await page.request.get(`/api/history?limit=100&search=${encodeURIComponent(name)}`, {
    headers: { "x-demo-rep": reps[0].id },
  });
  return (await response.json()).decisions as {
    decisionId: string;
    outcome: string;
    attemptId: string | null;
    effectiveAt: string;
  }[];
}
