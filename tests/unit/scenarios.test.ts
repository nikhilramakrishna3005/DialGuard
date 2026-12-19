import { DateTime } from "luxon";
import { describe, expect, it } from "vitest";

import { type ContactSeed, demoContacts } from "@/demo/data";
import { scenarios } from "@/demo/scenarios";

const contactOf = (scenario: (typeof scenarios)[number]): ContactSeed =>
  demoContacts[scenario.contact];

describe("demo scenarios", () => {
  it("covers T1 to T20 once each", () => {
    expect(scenarios.map((s) => s.id)).toEqual(
      Array.from({ length: 20 }, (_, i) => `T${i + 1}`),
    );
  });

  // Local times and states copied from the plan's test matrix.
  const matrix: Record<string, [state: string, localTime: string]> = {
    T1: ["OK", "20:30:00"], T2: ["OK", "20:30:00"], T3: ["OK", "14:00:00"],
    T4: ["OK", "20:30:00"], T5: ["OK", "20:30:00"], T6: ["OK", "21:30:00"],
    T7: ["OK", "21:30:00"], T8: ["FL", "20:30:00"], T9: ["FL", "20:00:00"],
    T10: ["FL", "20:00:01"], T11: ["FL", "10:00:00"], T12: ["FL", "10:00:00"],
    T13: ["TX", "10:00:00"], T14: ["TX", "10:00:00"], T15: ["FL", "10:00:00"],
    T16: ["FL", "10:00:00"], T17: ["FL", "20:30:00"], T18: ["FL", "10:00:00"],
    T19: ["TX", "10:00:00"], T20: ["TX", "10:00:00"],
  };

  it.each(scenarios)("$id has the planned state, time and weekday", (s) => {
    const contact = contactOf(s);
    const local = DateTime.fromISO(s.effectiveAt, {
      zone: contact.phones[s.phone].tz[0],
    });
    expect([contact.state, local.toFormat("HH:mm:ss")]).toEqual(matrix[s.id]);
    expect(local.weekday === 7).toBe(s.id === "T19");
  });

  it("T11 and T12 have three recent calls but stay under the daily cap", () => {
    const contact: ContactSeed = demoContacts.flFrequent;
    const now = DateTime.fromISO("2026-12-16T10:00:00", {
      zone: "America/New_York",
    });
    const times = contact.attempts!.map((a) =>
      DateTime.fromISO(a.at, { zone: "America/New_York" }),
    );
    expect(times.filter((t) => t > now.minus({ hours: 24 }) && t < now)).toHaveLength(3);
    expect(times.filter((t) => t.hasSame(now, "day"))).toHaveLength(1);
    expect(new Set(contact.attempts!.map((a) => a.phone)).size).toBe(2);
  });

  it("uses only phone numbers reserved for fictional use", () => {
    const contacts: ContactSeed[] = Object.values(demoContacts);
    const numbers = contacts.flatMap((c) => c.phones.map((p) => p.e164));
    for (const number of numbers) expect(number).toMatch(/^\+1\d{3}55501\d{2}$/);
    expect(new Set(numbers).size).toBe(numbers.length);
  });
});
