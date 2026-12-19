import type { contacts, repLicenses } from "@/db/schema";
import type { Subject } from "@/engine";

// Synthetic people only. Phone numbers use the 555-01xx range, which is
// reserved for fictional use.

type RepSeed = {
  name: string;
  licensesKnown: boolean;
  licenses: Pick<typeof repLicenses.$inferInsert, "state" | "lines">[];
};

export const reps = {
  ana: {
    name: "Ana",
    licensesKnown: true,
    licenses: [
      { state: "OK", lines: ["life"] },
      { state: "FL", lines: ["life"] },
      { state: "TX", lines: ["life"] },
    ],
  },
  ben: {
    name: "Ben",
    licensesKnown: true,
    licenses: [{ state: "TX", lines: ["life"] }],
  },
  cara: { name: "Cara", licensesKnown: false, licenses: [] },
  dev: {
    name: "Dev",
    licensesKnown: true,
    licenses: [{ state: "OK", lines: ["health"] }],
  },
} satisfies Record<string, RepSeed>;

export type RepKey = keyof typeof reps;

export type ContactSeed = {
  name: string;
  state: string;
  basis: (typeof contacts.$inferInsert)["solicitationBasis"];
  lastPurchaseAt?: string;
  lastInquiryAt?: string;
  phones: { e164: string; tz: string[]; onStateDnc: boolean | null }[];
  /** Recorded requests for a call. Contact-wide when `phone` is not set. */
  callRequests?: { phone?: number; at: string; source: string }[];
  /** Past calls, in order. `phone` is an index into `phones`. */
  attempts?: { rep: RepKey; phone: number; subject: Subject; at: string }[];
  /** Number-specific when `phone` is set, otherwise contact-wide. */
  optOut?: { rep: RepKey; phone?: number; source: string };
};

const CENTRAL = ["America/Chicago"];
const EASTERN = ["America/New_York"];

export const FINAL_EXPENSE = "final_expense" satisfies Subject;
export const MORTGAGE_PROTECTION = "mortgage_protection" satisfies Subject;

export const demoContacts = {
  okCold: {
    name: "Marvin Oakes",
    state: "OK",
    basis: "cold",
    phones: [{ e164: "+14055550101", tz: CENTRAL, onStateDnc: null }],
  },
  okCustomer: {
    name: "Lorraine Pruitt",
    state: "OK",
    basis: "existing_relationship",
    lastPurchaseAt: "2026-06-10T15:00:00-05:00",
    phones: [{ e164: "+14055550102", tz: CENTRAL, onStateDnc: null }],
  },
  okRequested: {
    name: "Dale Whitcomb",
    state: "OK",
    basis: "requested",
    lastInquiryAt: "2026-12-14T11:00:00-06:00",
    callRequests: [{ at: "2026-12-14T11:00:00-06:00", source: "web_form" }],
    phones: [{ e164: "+14055550103", tz: CENTRAL, onStateDnc: null }],
  },
  flCold: {
    name: "Rosa Delmar",
    state: "FL",
    basis: "cold",
    phones: [{ e164: "+13055550101", tz: EASTERN, onStateDnc: false }],
  },
  // Three calls within 24 hours of the scenario time. They span two local days
  // so that AG-DAILY (max 2 per day) does not decide T11 or T12.
  flFrequent: {
    name: "Walter Finch",
    state: "FL",
    basis: "cold",
    phones: [
      { e164: "+13055550102", tz: EASTERN, onStateDnc: false },
      { e164: "+13055550103", tz: EASTERN, onStateDnc: false },
    ],
    attempts: [
      { rep: "ana", phone: 0, subject: FINAL_EXPENSE, at: "2026-12-15T14:00:00-05:00" },
      { rep: "ana", phone: 1, subject: FINAL_EXPENSE, at: "2026-12-15T17:00:00-05:00" },
      { rep: "ana", phone: 0, subject: FINAL_EXPENSE, at: "2026-12-16T09:00:00-05:00" },
    ],
  },
  flDncUnknown: {
    name: "Gloria Santangelo",
    state: "FL",
    basis: "cold",
    phones: [{ e164: "+13055550104", tz: EASTERN, onStateDnc: null }],
  },
  flRequestedOnDnc: {
    name: "Hector Villareal",
    state: "FL",
    basis: "requested",
    lastInquiryAt: "2026-12-14T13:00:00-05:00",
    callRequests: [{ phone: 0, at: "2026-12-14T13:00:00-05:00", source: "web_form" }],
    phones: [{ e164: "+13055550105", tz: EASTERN, onStateDnc: true }],
  },
  flTwoZones: {
    name: "June Calloway",
    state: "FL",
    basis: "cold",
    phones: [
      {
        e164: "+18505550101",
        tz: ["America/New_York", "America/Chicago"],
        onStateDnc: false,
      },
    ],
  },
  flBasisUnknown: {
    name: "Stanley Brock",
    state: "FL",
    basis: "unknown",
    phones: [{ e164: "+13055550106", tz: EASTERN, onStateDnc: null }],
  },
  txOptedOut: {
    name: "Nadine Rowley",
    state: "TX",
    basis: "cold",
    phones: [
      { e164: "+15125550101", tz: CENTRAL, onStateDnc: null },
      { e164: "+15125550102", tz: CENTRAL, onStateDnc: null },
    ],
    optOut: { rep: "ana", source: "asked_on_call" },
  },
  txNumberOptedOut: {
    name: "Curtis Lindqvist",
    state: "TX",
    basis: "cold",
    phones: [
      { e164: "+15125550103", tz: CENTRAL, onStateDnc: null },
      { e164: "+15125550104", tz: CENTRAL, onStateDnc: null },
    ],
    optOut: { rep: "ana", phone: 1, source: "asked_on_call" },
  },
  txCold: {
    name: "Peggy Arnault",
    state: "TX",
    basis: "cold",
    phones: [{ e164: "+15125550105", tz: CENTRAL, onStateDnc: null }],
  },
  txCalledTwice: {
    name: "Vernon Tate",
    state: "TX",
    basis: "cold",
    phones: [{ e164: "+15125550106", tz: CENTRAL, onStateDnc: null }],
    attempts: [
      { rep: "ben", phone: 0, subject: FINAL_EXPENSE, at: "2026-12-16T08:30:00-06:00" },
      { rep: "ben", phone: 0, subject: FINAL_EXPENSE, at: "2026-12-16T09:15:00-06:00" },
    ],
  },
} satisfies Record<string, ContactSeed>;

export type ContactKey = keyof typeof demoContacts;
