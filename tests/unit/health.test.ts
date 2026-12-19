import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { checkDatabase } from "@/db/health";
import { DatabaseConfigError } from "@/env";

describe("checkDatabase", () => {
  const log = vi.spyOn(console, "error");
  beforeEach(() => void log.mockReset().mockImplementation(() => {}));
  afterEach(() => void vi.useRealTimers());

  it("reports ok when the ping succeeds", async () => {
    expect(await checkDatabase(async () => 1)).toBe("ok");
    expect(log).not.toHaveBeenCalled();
  });

  it("reports missing configuration", async () => {
    const ping = async () => {
      throw new DatabaseConfigError("DATABASE_URL is not set");
    };
    expect(await checkDatabase(ping)).toBe("not_configured");
  });

  it("logs only the code of a wrapped driver error", async () => {
    const cause = Object.assign(new Error("ENOTFOUND secret-host"), {
      code: "ENOTFOUND",
    });
    const ping = async () => {
      throw new Error("Failed query on secret-host", { cause });
    };
    expect(await checkDatabase(ping)).toBe("unreachable");
    expect(log.mock.calls.flat().join(" ")).toContain("ENOTFOUND");
    expect(log.mock.calls.flat().join(" ")).not.toContain("secret-host");
  });

  it("logs the code inside a WebSocket error event", async () => {
    const error = Object.assign(new Error("secret-host"), {
      code: "ECONNREFUSED",
    });
    expect(await checkDatabase(() => Promise.reject({ error }))).toBe(
      "unreachable",
    );
    expect(log.mock.calls.flat().join(" ")).toContain("ECONNREFUSED");
    expect(log.mock.calls.flat().join(" ")).not.toContain("secret-host");
  });

  it("reports unreachable when the ping hangs", async () => {
    vi.useFakeTimers();
    const result = checkDatabase(() => new Promise(() => {}), 1_000);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await result).toBe("unreachable");
  });
});
