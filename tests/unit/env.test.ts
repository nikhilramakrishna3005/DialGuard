import { describe, expect, it } from "vitest";

import { readDatabaseUrl } from "@/env";

describe("readDatabaseUrl", () => {
  it("returns a valid PostgreSQL URL unchanged", () => {
    const url = "postgresql://user:pass@db.example.test/app?sslmode=require";
    expect(readDatabaseUrl("DATABASE_URL", { DATABASE_URL: url })).toBe(url);
  });

  it.each([undefined, ""])("rejects a missing value (%j)", (value) => {
    expect(() =>
      readDatabaseUrl("DATABASE_URL", { DATABASE_URL: value }),
    ).toThrow("DATABASE_URL is not set");
  });

  it("does not fall back from the test database to the main one", () => {
    const env = { DATABASE_URL: "postgresql://db.example.test/app" };
    expect(() => readDatabaseUrl("TEST_DATABASE_URL", env)).toThrow(
      "TEST_DATABASE_URL is not set",
    );
  });

  it("rejects other protocols without revealing the value", () => {
    const env = { DATABASE_URL: "https://user:hunter2@db.example.test" };
    expect(() => readDatabaseUrl("DATABASE_URL", env)).toThrow(
      /^DATABASE_URL is not a valid PostgreSQL URL$/,
    );
  });
});
