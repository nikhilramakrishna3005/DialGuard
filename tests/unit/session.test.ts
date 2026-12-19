import { describe, expect, it } from "vitest";

import { readDemoAccess } from "@/env";
import { clientAddress, createLimiter } from "@/server/rate-limit";
import { createToken, isAccessCode, readSession, SESSION_COOKIE, workspaceIdFor } from "@/server/session";

const access = { accessCode: "unit-access-code", secret: "unit-session-secret-0123456789abcdef" };
const ID = "3f2b8c1e-1111-4222-8333-444455556666";
const LATER = new Date("2026-12-20T00:00:00Z");
const NOW = Date.parse("2026-12-19T00:00:00Z");
const withCookie = (cookie: string) => new Request("http://localhost", { headers: { cookie } });
const token = createToken(access, ID, LATER);

describe("session cookies", () => {
  it("reads back the workspace it was made for, among other cookies", () => {
    expect(readSession(withCookie(`a=1; ${SESSION_COOKIE}=${token}; b=2`), access, NOW)).toEqual({ workspaceId: ID });
  });

  it("expires at the stated time, by the server's clock", () => {
    const request = withCookie(`${SESSION_COOKIE}=${token}`);
    expect(readSession(request, access, LATER.getTime() - 1)).not.toBeNull();
    expect(readSession(request, access, LATER.getTime())).toBeNull();
  });

  it("refuses a change to any character", () => {
    for (let i = 0; i < token.length; i++) {
      const changed = token.slice(0, i) + (token[i] === "0" ? "1" : "0") + token.slice(i + 1);
      expect(readSession(withCookie(`${SESSION_COOKIE}=${changed}`), access, NOW), `character ${i}`).toBeNull();
    }
  });

  it("refuses a cookie under a similar name", () => {
    expect(readSession(withCookie(`dialguard_session=${token}`), access, NOW)).toBeNull();
    expect(readSession(new Request("http://localhost"), access, NOW)).toBeNull();
  });
});

describe("access code", () => {
  it("must match exactly", () => {
    expect(isAccessCode(access, "unit-access-code")).toBe(true);
    for (const code of ["", "unit-access-cod", "unit-access-codee", "UNIT-ACCESS-CODE"]) expect(isAccessCode(access, code)).toBe(false);
  });

  it("gives one workspace per request key, which depends on the secret", () => {
    expect(workspaceIdFor(access, "k")).toBe(workspaceIdFor(access, "k"));
    expect(workspaceIdFor(access, "k")).not.toBe(workspaceIdFor(access, "j"));
    expect(workspaceIdFor({ ...access, secret: "z".repeat(40) }, "k")).not.toBe(workspaceIdFor(access, "k"));
  });

  it("is unavailable unless every setting is present and long enough", () => {
    const env = { DEMO_MODE: "true", DEMO_ACCESS_CODE: access.accessCode, DEMO_SESSION_SECRET: access.secret };
    expect(readDemoAccess(env)).toEqual(access);
    for (const change of [
      { DEMO_MODE: "false" }, { DEMO_MODE: undefined }, { DEMO_ACCESS_CODE: "" }, { DEMO_ACCESS_CODE: "eleven-char" },
      { DEMO_SESSION_SECRET: undefined }, { DEMO_SESSION_SECRET: "x".repeat(31) }, { DEMO_ACCESS_CODE: access.secret },
    ]) expect(readDemoAccess({ ...env, ...change }), JSON.stringify(change)).toBeNull();
  });
});

describe("attempt limit", () => {
  it("counts each client alone and resets after the window", () => {
    const allow = createLimiter(2, 1_000);
    expect([allow("a", 0), allow("a", 1), allow("a", 2), allow("b", 2)]).toEqual([true, true, false, true]);
    expect([allow("a", 999), allow("a", 1_000)]).toEqual([false, true]);
  });

  it("holds a bounded number of clients", () => {
    const allow = createLimiter(1, 1_000, 2);
    allow("a", 0);
    allow("b", 0);
    allow("c", 0); // Forgets the oldest, "a".
    expect([allow("b", 1), allow("a", 1)]).toEqual([false, true]);
  });

  it("uses the first forwarded address", () => {
    const from = (headers: Record<string, string>) => clientAddress(new Request("http://localhost", { headers }));
    expect(from({ "x-forwarded-for": "192.0.2.1, 10.0.0.1" })).toBe("192.0.2.1");
    expect(from({})).toBe("unknown");
  });
});
