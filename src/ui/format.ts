import { DateTime } from "luxon";

import type { Subject } from "@/engine";

/** When to evaluate a call. A chosen time is the prospect's local clock time. */
export type When = { mode: "now" } | { mode: "chosen"; date: string; time: string };

export const SUBJECTS: Record<Subject, string> = {
  final_expense: "Final expense",
  mortgage_protection: "Mortgage protection",
};

const STATES: Record<string, string> = {
  OK: "Oklahoma",
  FL: "Florida",
  TX: "Texas",
};
export const stateName = (code: string) => STATES[code] ?? code;

export const formatPhone = (e164: string) =>
  e164.replace(/^\+1(\d{3})(\d{3})(\d{4})$/, "($1) $2-$3");

/** The last four digits, enough to tell one prospect's numbers apart. */
export const shortPhone = (e164: string) => `…${e164.slice(-4)}`;

const inZone = (iso: string, zone: string) =>
  DateTime.fromISO(iso, { zone, locale: "en-US" });

export const formatTime = (iso: string, zone: string) =>
  inZone(iso, zone).toFormat(
    inZone(iso, zone).second ? "h:mm:ss a" : "h:mm a",
  );
export const formatDay = (iso: string, zone: string) =>
  inZone(iso, zone).toFormat("ccc, LLL d");
export const formatZone = (iso: string, zone: string) =>
  inZone(iso, zone).toFormat("ZZZZ");
export const formatMoment = (iso: string, zone: string) =>
  `${formatTime(iso, zone)}, ${formatDay(iso, zone)}`;

/** "8:30 PM", or "8:30 PM or 7:30 PM" when the timezone isn't certain. */
export const formatTimes = (iso: string, zones: string[]) =>
  [...new Set(zones.map((zone) => formatTime(iso, zone)))].join(" or ");

/** The instant for a chosen local time. Undefined means now, or incomplete. */
export function effectiveAt(when: When, zone: string): string | undefined {
  if (when.mode === "now") return undefined;
  const local = DateTime.fromISO(`${when.date}T${when.time}`, { zone });
  return local.toISO({ suppressMilliseconds: true }) ?? undefined;
}

/** The local time to choose for an instant, rounded up to a whole minute. */
export function whenFrom(iso: string, zone: string): When {
  const exact = inZone(iso, zone);
  const minute = exact.startOf("minute");
  const local = exact > minute ? minute.plus({ minutes: 1 }) : minute;
  return {
    mode: "chosen",
    date: local.toFormat("yyyy-MM-dd"),
    time: local.toFormat("HH:mm"),
  };
}

/**
 * The engine returns the first millisecond that passes. A frequency window
 * includes its last instant, so a limit that clears just after 2:00 PM comes
 * back as 2:00:00.001 and reads "After 2:00 PM". Any other part of a minute is
 * rounded up, so the time shown is never too early.
 */
export function formatNextCheck(iso: string, zone: string): string {
  const justBefore = inZone(iso, zone).minus({ milliseconds: 1 });
  if (justBefore.toMillis() % 60_000 === 0) {
    return `After ${formatMoment(justBefore.toISO()!, zone)}`;
  }
  const minute = new Date(Math.ceil(Date.parse(iso) / 60_000) * 60_000);
  return formatMoment(minute.toISOString(), zone);
}

export const formatWhen = (when: When & { mode: "chosen" }) =>
  DateTime.fromISO(`${when.date}T${when.time}`, { locale: "en-US" }).toFormat("h:mm a, ccc, LLL d");

/** The first day after `iso`, in the zone, that isn't a Sunday. */
export function nextWeekday(iso: string, zone: string): string {
  let day = inZone(iso, zone).plus({ days: 1 });
  if (day.weekday === 7) day = day.plus({ days: 1 });
  return day.toFormat("yyyy-MM-dd");
}
