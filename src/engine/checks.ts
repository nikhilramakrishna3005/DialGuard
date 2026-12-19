import type { Context } from "./exemptions";
import { agree, localTime, toMillis } from "./time";
import type { CheckResult, Rule } from "./types";

export type Check = { check: CheckResult; detail: string };

const HOUR = 3_600_000;

type RuleOf<K extends Rule["kind"]> = Extract<Rule, { kind: K }>;
type ZoneCheck = { passes: boolean; detail: string };

/** Runs a check in every timezone candidate. Disagreement is unknown. */
function inEveryZone(zones: string[], run: (zone: string) => ZoneCheck): Check {
  const checks = zones.map(run);
  return {
    check: agree(
      checks.map((c): CheckResult => (c.passes ? "pass" : "fail")),
    ),
    detail:
      checks.map((c) => c.detail).join("; ") ||
      "The contact's timezone is not valid",
  };
}

// Both ends are inclusive to the second: with an end of 20:00, the whole second
// 20:00:00 passes and 20:00:01 fails.
function windowIn(rule: RuleOf<"calling_window">, at: number, zone: string) {
  const { start, end } = rule.params;
  const time = localTime(at, zone).toFormat("HH:mm:ss");
  return {
    passes: time >= `${start}:00` && time <= `${end}:00`,
    detail: `${time} in ${zone}, window ${start}–${end}`,
  };
}

// The local day runs from startOf("day"), so 23- and 25-hour days are handled.
// Attempts after `at` are excluded. One at exactly `at` counts, so two requests
// made for the same instant can't both miss each other.
function dailyIn(
  rule: RuleOf<"daily_cap">,
  attempts: number[],
  at: number,
  zone: string,
) {
  const dayStart = localTime(at, zone).startOf("day").toMillis();
  const count = attempts.filter((t) => t >= dayStart && t <= at).length;
  return {
    passes: count < rule.params.max,
    detail: `${count} of ${rule.params.max} attempts used today in ${zone}`,
  };
}

function dayIn(rule: RuleOf<"day_restriction">, at: number, zone: string) {
  const local = localTime(at, zone);
  return {
    passes: !rule.params.weekdays.includes(local.weekday),
    detail: `${local.toFormat("cccc")} in ${zone}`,
  };
}

// The window is N elapsed hours and includes both ends: an attempt exactly N
// hours ago still counts. Counting one too many only delays a call.
function inRollingWindow(
  rule: RuleOf<"frequency_cap">,
  { facts }: Context,
  at: number,
): number[] {
  const from = at - rule.params.windowHours * HOUR;
  return facts.attempts
    .filter(
      (attempt) =>
        !rule.params.sameSubject || attempt.subject === facts.request.subject,
    )
    .map((attempt) => toMillis(attempt.effectiveAt))
    .filter((t) => t >= from && t <= at)
    .sort((a, b) => a - b);
}

const attemptTimes = ({ facts }: Context) =>
  facts.attempts.map((attempt) => toMillis(attempt.effectiveAt));

/** Runs a rule's check at `at`, which is usually context.at. */
export function runCheck(rule: Rule, context: Context, at: number): Check {
  const { facts, zones } = context;
  switch (rule.kind) {
    case "opt_out": {
      if (facts.optOuts.some((o) => o.scope === "contact")) {
        return { check: "fail", detail: "The contact opted out on all numbers" };
      }
      const thisNumber = facts.optOuts.some(
        (o) => o.scope === "number" && o.phoneNumberId === facts.phone.id,
      );
      return thisNumber
        ? { check: "fail", detail: "The contact opted out on this number" }
        : { check: "pass", detail: "No opt-out covers this number" };
    }
    case "state_dnc": {
      const listed = facts.phone.onStateDnc;
      if (listed === null) {
        return { check: "unknown", detail: "State list status is not known" };
      }
      return listed
        ? { check: "fail", detail: "The number is on the state list" }
        : { check: "pass", detail: "The number is not on the state list" };
    }
    case "calling_window":
      return inEveryZone(zones, (zone) => windowIn(rule, at, zone));
    case "daily_cap": {
      const attempts = attemptTimes(context);
      return inEveryZone(zones, (zone) => dailyIn(rule, attempts, at, zone));
    }
    case "day_restriction":
      return inEveryZone(zones, (zone) => dayIn(rule, at, zone));
    case "frequency_cap": {
      const { max, windowHours, sameSubject } = rule.params;
      const count = inRollingWindow(rule, context, at).length;
      return {
        check: count < max ? "pass" : "fail",
        detail: `${count} of ${max} ${sameSubject ? "same-subject " : ""}attempts used in ${windowHours} hours, across all numbers`,
      };
    }
  }
}

/** The earliest instant after `at` when a failing time-based rule can pass. */
function clearsAt(rule: Rule, context: Context, at: number): number | null {
  const { zones } = context;
  const nextDay = (zone: string) =>
    localTime(at, zone).startOf("day").plus({ days: 1 }).startOf("day");
  const latest = (
    run: (zone: string) => ZoneCheck,
    clears: (zone: string) => number,
  ) => Math.max(at, ...zones.filter((z) => !run(z).passes).map(clears));

  switch (rule.kind) {
    case "calling_window":
      return latest(
        (zone) => windowIn(rule, at, zone),
        (zone) => {
          const [hour, minute] = rule.params.start.split(":").map(Number);
          const today = localTime(at, zone).startOf("day");
          const opens = today.set({ hour, minute }).toMillis();
          return opens > at
            ? opens
            : nextDay(zone).set({ hour, minute }).toMillis();
        },
      );
    case "daily_cap": {
      const attempts = attemptTimes(context);
      return latest(
        (zone) => dailyIn(rule, attempts, at, zone),
        (zone) => nextDay(zone).toMillis(),
      );
    }
    case "day_restriction":
      return latest(
        (zone) => dayIn(rule, at, zone),
        (zone) => nextDay(zone).toMillis(),
      );
    case "frequency_cap": {
      const counted = inRollingWindow(rule, context, at);
      const { max, windowHours } = rule.params;
      // One millisecond later, because the window includes its boundary.
      return counted.length < max
        ? at
        : counted[counted.length - max] + windowHours * HOUR + 1;
    }
    case "opt_out":
    case "state_dnc":
      return null;
  }
}

const HORIZON = 31 * 24 * HOUR;

/**
 * The earliest instant when all the given rules pass together, or null if there
 * is none within 31 days. Assumes no new attempts and unchanged facts.
 */
export function nextPassingTime(rules: Rule[], context: Context): number | null {
  let at = context.at;
  while (at <= context.at + HORIZON) {
    const failing = rules.filter(
      (rule) => runCheck(rule, context, at).check !== "pass",
    );
    if (failing.length === 0) return at;
    let next = at;
    for (const rule of failing) {
      const clears = clearsAt(rule, context, at);
      if (clears === null) return null;
      next = Math.max(next, clears);
    }
    if (next <= at) return null;
    at = next;
  }
  return null;
}
