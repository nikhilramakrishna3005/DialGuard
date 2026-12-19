import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DecisionPanel } from "@/components/decision-panel";
import { type Evidence, evaluate } from "@/engine";
import { callingHours, checkStatus, decisiveExemptions, exemptionNote, explanation, nextStep, plain, sortChecks } from "@/ui/explain";
import { effectiveAt, formatNextCheck, formatTimes, nextWeekday, whenFrom } from "@/ui/format";
import { scenarios } from "@/demo/scenarios";
import { agencyA, factsFor } from "../unit/support";

const item = (patch: Partial<Evidence>): Evidence => ({
  ruleKey: "OK-HOURS",
  kind: "calling_window",
  layer: "statutory",
  policyVersion: 4,
  applicability: "applies",
  applicabilityDetail: "In scope",
  check: "pass",
  detail: "20:30:00 in America/Chicago, window 08:00–20:00",
  result: "pass",
  citationLabel: "Example",
  ...patch,
}) as Evidence;

describe("explaining a decision", () => {
  it("never words a pass as permission to call", () => {
    const text = explanation("allowed", "Checks pass for now. Authorize the call before dialing.");
    expect(text).toContain("isn’t legal clearance");
    expect(text).not.toMatch(/authorize|approved|safe to call/i);
  });

  it("drops the prefix that repeats the headline", () => {
    expect(explanation("blocked", "Do not dial: this contact has reached today's call limit.")).toBe("This contact has reached today’s call limit.");
  });

  it("puts times, zones and states in plain words", () => {
    expect(plain("20:30:00 in America/Chicago, window 08:00–20:00")).toBe("8:30 PM in Central time, allowed 8 AM to 8 PM");
    expect(plain("20:00:01 in America/New_York, window 08:00–20:00")).toBe("8:00:01 PM in Eastern time, allowed 8 AM to 8 PM");
    expect(plain("Active OK license covers life")).toBe("Active Oklahoma license covers life");
  });

  it("separates an exemption from a rule that doesn’t apply", () => {
    const exempt = item({ result: "ignored", applicability: "exempt", exemption: "insurance_license_in_scope", applicabilityDetail: "Active OK license covers life", check: "fail" } as Partial<Evidence>);
    expect(checkStatus(exempt)).toBe("Exempt");
    expect(checkStatus(item({ result: "ignored" }))).toBe("Doesn’t apply");
    expect(decisiveExemptions([exempt, { ...exempt, check: "pass" }])).toEqual([exempt]);
    expect(exemptionNote(exempt)).toBe("Oklahoma calling hours don’t apply: active Oklahoma license covers life.");
  });

  it("puts the deciding check first", () => {
    const blocked = item({ result: "blocked" });
    expect(sortChecks([item({}), item({ result: "ignored" }), blocked])[0]).toBe(blocked);
  });

  it("shows the strictest hours that apply, and ignores the rest", () => {
    const federal = item({ ruleKey: "FED-HOURS", detail: "10:00:00 in America/New_York, window 08:00–21:00" });
    const florida = item({ ruleKey: "FL-CONSERVATIVE-HOURS", detail: "10:00:00 in America/New_York, window 08:00–20:00" });
    const ignored = item({ detail: "10:00:00 in America/New_York, window 09:00–10:00", result: "ignored" });
    expect(callingHours([federal, florida, ignored])).toEqual({
      opens: 480, closes: 1200, now: [600], setBy: ["Florida calling hours"], unconfirmed: false,
    });
  });

  it("names every configured rule behind the hours, and says when one may not apply", () => {
    const early = item({ ruleKey: "FED-HOURS", detail: "10:00:00 in America/Chicago, window 08:00–18:00" });
    const late = item({ ruleKey: "AG-WINDOW", applicability: "unknown", detail: "10:00:00 in America/Chicago, window 09:00–21:00" });
    expect(callingHours([early, late])).toMatchObject({
      opens: 540, closes: 1080, setBy: ["Federal calling hours", "Agency calling hours"], unconfirmed: true,
    });
  });

  it("never offers a way around an opt-out", () => {
    expect(nextStep("blocked", [item({ kind: "opt_out", result: "blocked" })])).toContain("can’t be overridden");
  });

  // The screen reads hours out of the engine's text, so a wording change there
  // must fail here.
  it("finds the hours in real engine evidence", () => {
    const at = "2026-12-16T20:30:00-06:00";
    const scenario = scenarios.find((s) => s.contact === "okCold" && s.rep === "dev")!;
    const { evidence } = evaluate(factsFor(scenario), agencyA(), at);
    expect(callingHours(evidence)).toEqual({
      opens: 480, closes: 1200, now: [1230], setBy: ["Oklahoma calling hours"], unconfirmed: false,
    });
  });
});

describe("the next time to check", () => {
  afterEach(cleanup);
  const NY = "America/New_York";

  /** The real engine's answer for three Florida calls in 24 hours, as shown. */
  function blockedByLimit(firstCall: string) {
    const scenario = scenarios.find((s) => factsFor(s).contact.state === "FL")!;
    const facts = factsFor(scenario);
    const attempts = [firstCall, "2026-12-15T17:00:00-05:00", "2026-12-16T09:00:00-05:00"].map((at) => ({
      phoneNumberId: facts.phone.id, subject: facts.request.subject, effectiveAt: at,
    }));
    const at = "2026-12-16T10:00:00-05:00";
    const limited = { ...facts, phone: { ...facts.phone, tzCandidates: [NY], onStateDnc: false }, attempts };
    const check = (when: string) => evaluate(limited, agencyA(), when);
    const onTryTime = vi.fn();
    render(
      <DecisionPanel result={{ ...check(at), effectiveAt: at, simulatedTime: true }} zones={[NY]} status="Preview" onTryTime={onTryTime} />,
    );
    return { check, onTryTime, nextCheckAt: check(at).nextCheckAt };
  }

  it("says “After 2:00 PM” when a limit clears just after it, and keeps the exact time", async () => {
    const { check, onTryTime, nextCheckAt } = blockedByLimit("2026-12-15T14:00:00-05:00");
    expect(screen.getByText("Next time to check: After 2:00 PM, Wed, Dec 16, their time")).toBeTruthy();
    expect(screen.queryByText(/2:01/)).toBeNull();

    // The engine is unchanged: 2:00 PM itself is still over the limit.
    expect(nextCheckAt).toBe("2026-12-16T19:00:00.001Z");
    const limit = (at: string) => check(at).evidence.find((e) => e.ruleKey === "FL-CONSERVATIVE-FREQ")!.result;
    expect([limit("2026-12-16T19:00:00.000Z"), limit("2026-12-16T19:00:00.001Z")]).toEqual(["blocked", "pass"]);

    await userEvent.click(screen.getByRole("button", { name: "Preview that time" }));
    expect(onTryTime).toHaveBeenCalledWith("2026-12-16T19:00:00.001Z");
  });

  it("never shows a time that is too early when a limit clears mid-minute", () => {
    blockedByLimit("2026-12-15T14:00:23.456-05:00");
    expect(screen.getByText("Next time to check: 2:01 PM, Wed, Dec 16, their time")).toBeTruthy();
  });

  it("shows an opening time as it is", () => {
    expect(formatNextCheck("2026-12-17T13:00:00.000Z", NY)).toBe("8:00 AM, Thu, Dec 17");
  });

  it("names the right day when a limit clears just after midnight", () => {
    expect(formatNextCheck("2026-12-17T05:00:00.001Z", NY)).toBe("After 12:00 AM, Thu, Dec 17");
  });
});

describe("times", () => {
  it("reads a chosen time in the prospect’s timezone, not the browser’s", () => {
    const when = { mode: "chosen" as const, date: "2026-12-16", time: "20:30" };
    expect(effectiveAt(when, "America/Chicago")).toBe("2026-12-16T20:30:00-06:00");
    expect(effectiveAt({ ...when, time: "" }, "America/Chicago")).toBeUndefined();
    expect(effectiveAt({ mode: "now" }, "America/Chicago")).toBeUndefined();
  });

  it("rounds up, so a suggested time is never too early", () => {
    expect(whenFrom("2026-12-16T19:00:00.001Z", "America/New_York")).toEqual({ mode: "chosen", date: "2026-12-16", time: "14:01" });
  });

  it("shows both times when the timezone is uncertain", () => {
    expect(formatTimes("2026-12-17T01:30:00Z", ["America/New_York", "America/Chicago"])).toBe("8:30 PM or 7:30 PM");
  });

  it("skips Sunday", () => {
    expect(nextWeekday("2026-12-19T16:00:00Z", "America/Chicago")).toBe("2026-12-21");
  });
});
