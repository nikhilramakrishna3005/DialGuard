import { describe, expect, it } from "vitest";

import { isDemoMode } from "@/env";
import { ServiceError } from "@/server/errors";
import {
  parseDecisionsQuery,
  parseDialRequest,
  parseIdempotencyKey,
  parseOptOut,
  requestHash,
} from "@/server/requests";

const ID = "3f0e8f5c-6a52-4c1e-9d0a-0b8f7c1d2e3f";
const OTHER_ID = "a1b2c3d4-0000-4000-8000-000000000001";
const body = {
  contactId: ID,
  phoneNumberId: OTHER_ID,
  subject: "final_expense",
  callType: "commercial_solicitation",
  productLine: "life",
};
const at = "2026-12-16T10:00:00-06:00";

function failure(run: () => unknown) {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(ServiceError);
    return error as ServiceError;
  }
  throw new Error("The request was accepted");
}

describe("dial requests", () => {
  it.each<[string, unknown, string]>([
    ["free-text subject", { ...body, subject: "Final Expense" }, "subject"],
    ["padded subject", { ...body, subject: "final_expense " }, "subject"],
    ["upper-case subject", { ...body, subject: "FINAL_EXPENSE" }, "subject"],
    ["missing subject", { ...body, subject: undefined }, "subject"],
    ["other call type", { ...body, callType: "service_call" }, "callType"],
    ["invalid contact id", { ...body, contactId: "1" }, "contactId"],
    ["empty product line", { ...body, productLine: " " }, "productLine"],
    ["control character", { ...body, productLine: "li\u0000fe" }, "productLine"],
    ["organization id from the client", { ...body, orgId: ID }, ""],
    ["local time without an offset", { ...body, effectiveAt: "2026-12-16T10:00:00" }, "effectiveAt"],
    ["implausible year", { ...body, effectiveAt: "0000-01-01T00:00:00Z" }, "effectiveAt"],
    ["not an object", [], ""],
    ["nothing", undefined, ""],
  ])("rejects %s", (_name, input, path) => {
    const error = failure(() => parseDialRequest(input, true));
    expect(error).toMatchObject({ status: 400, code: "invalid_request" });
    expect(error.issues?.map((issue) => issue.path)).toContain(path);
  });

  it("accepts a time override only in demo mode", () => {
    expect(failure(() => parseDialRequest({ ...body, effectiveAt: at }, false))).toMatchObject({
      status: 400,
      code: "time_override_disabled",
    });
    expect(parseDialRequest({ ...body, effectiveAt: at }, true).effectiveAt).toBe("2026-12-16T16:00:00.000Z");
    expect(parseDialRequest(body, false).effectiveAt).toBeNull();
  });

  it.each([
    [undefined, false],
    ["", false],
    ["false", false],
    ["1", false],
    ["true", true],
  ])("DEMO_MODE=%j is %s", (DEMO_MODE, expected) => {
    expect(isDemoMode({ DEMO_MODE })).toBe(expected);
  });
});

describe("request hash", () => {
  const hash = (patch: object = {}, rep = ID) =>
    requestHash(rep, parseDialRequest({ ...body, ...patch }, true));

  it("ignores differences that don't change the request", () => {
    expect(hash({ contactId: ID.toUpperCase(), productLine: " life " })).toBe(hash());
    expect(hash({ effectiveAt: null })).toBe(hash());
    expect(hash({ effectiveAt: at })).toBe(hash({ effectiveAt: "2026-12-16T16:00:00Z" }));
    expect(hash({ productLine: null })).toBe(hash({ productLine: undefined }));
  });

  it("changes with every field and the rep", () => {
    const hashes = [
      hash(),
      hash({ contactId: OTHER_ID }),
      hash({ phoneNumberId: ID }),
      hash({ subject: "mortgage_protection" }),
      hash({ productLine: "health" }),
      hash({ productLine: null }),
      hash({ effectiveAt: at }),
      hash({}, OTHER_ID),
    ];
    expect(new Set(hashes).size).toBe(hashes.length);
  });
});

describe("other input", () => {
  it.each<[string, unknown]>([
    ["number scope without a number", { contactId: ID, scope: "number", source: "asked_on_call" }],
    ["contact scope with a number", { contactId: ID, scope: "contact", phoneNumberId: ID, source: "asked_on_call" }],
    ["unknown scope", { contactId: ID, scope: "household", source: "asked_on_call" }],
    ["no source", { contactId: ID, scope: "contact" }],
    ["organization id from the client", { contactId: ID, scope: "contact", source: "asked_on_call", orgId: ID }],
  ])("rejects an opt-out with %s", (_name, input) => {
    expect(failure(() => parseOptOut(input)).status).toBe(400);
  });

  it.each(["", "contactId=1", `contactId=${ID}&limit=0`, `contactId=${ID}&limit=101`, `contactId=${ID}&limit=x`, `contactId=${ID}&orgId=${ID}`])(
    "rejects decisions query %j",
    (query) => {
      expect(failure(() => parseDecisionsQuery(new URLSearchParams(query))).status).toBe(400);
    },
  );

  it("limits decisions to 20 by default", () => {
    expect(parseDecisionsQuery(new URLSearchParams({ contactId: ID }))).toEqual({ contactId: ID, limit: 20 });
  });

  it.each([null, "", "two words", "x".repeat(201), "é"])("rejects Idempotency-Key %j", (key) => {
    expect(failure(() => parseIdempotencyKey(key))).toMatchObject({ status: 400, code: "invalid_idempotency_key" });
  });
});
