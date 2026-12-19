import { type ContactKey, demoContacts, type RepKey, reps as demoReps } from "@/demo/data";
import type { Subject } from "@/engine";
import type { ContactSummary, DemoRep } from "./api";

// Inputs only. Outcomes are never written here: the screen shows whatever the
// real preview returns for each call.

export type ScenarioCall = {
  label: string;
  rep: RepKey;
  contact: ContactKey;
  /** Index into the contact's phones in the demo data. */
  phone: number;
  subject: Subject;
  /** The prospect's local time. */
  date: string;
  time: string;
};

export type Scenario = {
  id: string;
  title: string;
  question: string;
  calls: ScenarioCall[];
};

const call = (
  label: string,
  rep: RepKey,
  contact: ContactKey,
  time: string,
  rest: Partial<ScenarioCall> = {},
): ScenarioCall => ({
  label,
  rep,
  contact,
  time,
  phone: 0,
  subject: "final_expense",
  date: "2026-12-16",
  ...rest,
});

export const SCENARIOS: Scenario[] = [
  {
    id: "license",
    title: "Same call, different license",
    question: "It’s 8:30 PM in Oklahoma. Does the rep’s life insurance license matter?",
    calls: [
      call("Ana has an Oklahoma life license", "ana", "okCold", "20:30"),
      call("Dev’s Oklahoma license covers health only", "dev", "okCold", "20:30"),
    ],
  },
  {
    id: "unknown-license",
    title: "License not confirmed",
    question: "Nobody has confirmed Cara’s licenses. Does the time of day change what she can do?",
    calls: [
      call("Cara calls Oklahoma at 8:30 PM", "cara", "okCold", "20:30"),
      call("Cara calls Oklahoma at 2:00 PM", "cara", "okCold", "14:00"),
    ],
  },
  {
    id: "florida-hours",
    title: "Florida’s evening cutoff",
    question: "This agency takes a cautious reading of Florida’s calling hours. What does one minute change?",
    calls: [
      call("Ana calls at exactly 8:00 PM", "ana", "flCold", "20:00"),
      call("Ana calls at 8:01 PM", "ana", "flCold", "20:01"),
    ],
  },
  {
    id: "uncertain",
    title: "When something is unknown",
    question: "What happens when the records don’t settle where someone is, or whether they’re on a list?",
    calls: [
      call("June’s number could be in two timezones", "ana", "flTwoZones", "20:30"),
      call("Gloria’s do-not-call status is unknown", "ana", "flDncUnknown", "10:00"),
    ],
  },
  {
    id: "opt-out",
    title: "One opt-out, every rep",
    question: "Nadine asked Ana to stop calling. Can Ben try, or use her other number?",
    calls: [
      call("Ben calls Nadine’s first number", "ben", "txOptedOut", "10:00"),
      call("Ben tries her second number", "ben", "txOptedOut", "10:00", { phone: 1 }),
    ],
  },
  {
    id: "frequency",
    title: "Limits follow the person",
    question: "Walter was called three times in a day, across two numbers. Does switching numbers help?",
    calls: [
      call("A fourth call, first number", "ana", "flFrequent", "10:00"),
      call("A fourth call, second number", "ana", "flFrequent", "10:00", { phone: 1 }),
      call("First number, different subject", "ana", "flFrequent", "10:00", { subject: "mortgage_protection" }),
    ],
  },
];

/** Finds the seeded records by the names and numbers in the demo data. */
export function findCall(call: Pick<ScenarioCall, "rep" | "contact" | "phone">, reps: DemoRep[], contacts: ContactSummary[]) {
  const person = demoContacts[call.contact];
  const rep = reps.find((r) => r.name === demoReps[call.rep].name);
  const contact = contacts.find((c) => c.name === person.name);
  const phone = contact?.phones.find((p) => p.e164 === person.phones[call.phone].e164);
  return rep && contact && phone ? { rep, contact, phone } : null;
}
