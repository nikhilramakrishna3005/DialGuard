import { type ContactSeed, demoContacts, reps } from "@/demo/data";
import {
  agencyARules,
  agencyWindowRule,
  mandatoryRules,
  type PolicyRuleSeed,
  statutoryRules,
} from "@/demo/policies";
import type { Scenario } from "@/demo/scenarios";
import type { Evaluation, Facts, PolicySnapshot } from "@/engine";

export const ORG = "org-a";

const toRule = (rule: PolicyRuleSeed) => ({
  ...rule,
  ruleGroup: rule.ruleGroup ?? null,
  interpretationNote: rule.interpretationNote ?? null,
  citationUrl: rule.citationUrl ?? null,
});

const snapshot = (agencyRules: PolicyRuleSeed[]): PolicySnapshot => ({
  sets: [
    { id: "mandatory", orgId: null, layer: "mandatory", version: 1, rules: mandatoryRules.map(toRule) },
    { id: "statutory", orgId: null, layer: "statutory", version: 4, rules: statutoryRules.map(toRule) },
    { id: "agency", orgId: ORG, layer: "agency", version: 2, rules: agencyRules.map(toRule) },
  ],
});

/** Agency A has every rule. Agency B has only the calling window. */
export const agencyA = () => snapshot(agencyARules);
export const agencyB = () => snapshot([agencyWindowRule]);

/** The facts a scenario describes, taken from the same data as the seed. */
export function factsFor(scenario: Scenario, orgId = ORG): Facts {
  const contact: ContactSeed = demoContacts[scenario.contact];
  const rep = reps[scenario.rep];
  const { optOut } = contact;
  return {
    orgId,
    request: {
      subject: scenario.subject,
      callType: scenario.callType,
      productLine: scenario.productLine,
    },
    rep: {
      id: scenario.rep,
      licensesKnown: rep.licensesKnown,
      licenses: rep.licenses.map((license) => ({
        ...license,
        status: "active",
        expiresOn: "2028-12-31",
      })),
    },
    contact: {
      id: scenario.contact,
      orgId,
      state: contact.state,
      solicitationBasis: contact.basis,
      lastPurchaseAt: contact.lastPurchaseAt ?? null,
      lastInquiryAt: contact.lastInquiryAt ?? null,
      relationshipTerminatedAt: null,
    },
    phone: {
      id: `phone-${scenario.phone}`,
      tzCandidates: contact.phones[scenario.phone].tz,
      onStateDnc: contact.phones[scenario.phone].onStateDnc,
    },
    callRequests: (contact.callRequests ?? []).map((request) => ({
      orgId,
      contactId: scenario.contact,
      phoneNumberId:
        request.phone === undefined ? null : `phone-${request.phone}`,
      requestedAt: request.at,
      source: request.source,
    })),
    optOuts: !optOut
      ? []
      : optOut.phone === undefined
        ? [{ scope: "contact" }]
        : [{ scope: "number", phoneNumberId: `phone-${optOut.phone}` }],
    attempts: (contact.attempts ?? []).map((attempt) => ({
      phoneNumberId: `phone-${attempt.phone}`,
      subject: attempt.subject,
      effectiveAt: attempt.at,
    })),
  };
}

/** A valid call that every rule allows: Texas, Wednesday, 10:00 local. */
export const TEN_AM = "2026-12-16T10:00:00-06:00";
export function baseFacts(): Facts {
  return {
    orgId: ORG,
    request: {
      subject: "final_expense",
      callType: "commercial_solicitation",
      productLine: "life",
    },
    rep: {
      id: "rep",
      licensesKnown: true,
      licenses: ["OK", "FL", "TX"].map((state) => ({
        state,
        lines: ["life"],
        status: "active" as const,
        expiresOn: "2028-12-31",
      })),
    },
    contact: {
      id: "contact",
      orgId: ORG,
      state: "TX",
      solicitationBasis: "cold",
      lastPurchaseAt: null,
      lastInquiryAt: null,
      relationshipTerminatedAt: null,
    },
    phone: {
      id: "phone-0",
      tzCandidates: ["America/Chicago"],
      onStateDnc: false,
    },
    callRequests: [],
    optOuts: [],
    attempts: [],
  };
}

export function evidenceFor(evaluation: Evaluation, ruleKey: string) {
  const entry = evaluation.evidence.find((e) => e.ruleKey === ruleKey);
  if (!entry) throw new Error(`No evidence for ${ruleKey}`);
  return entry;
}
