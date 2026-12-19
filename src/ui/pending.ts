import type { DialInput } from "./api";
import type { When } from "./format";

// An authorization is stored here before it is sent, and removed once its
// outcome is known. If the reply is lost, even to a page reload, the same
// request can be sent again with the same key. sessionStorage keeps it to this
// tab. Contact and rep ids belong to one workspace, so it can't leak into another.

export type Pending = {
  key: string;
  repId: string;
  input: DialInput;
  when: When;
};

const NAME = "dialguard.pending";
/** Used only when the browser blocks storage. Doesn't survive a reload. */
let fallback: Record<string, Pending> = {};

function read(): Record<string, Pending> {
  if (typeof window === "undefined") return {};
  try {
    const stored: unknown = JSON.parse(sessionStorage.getItem(NAME) ?? "null");
    return stored && typeof stored === "object" ? (stored as Record<string, Pending>) : fallback;
  } catch {
    return fallback;
  }
}

function write(all: Record<string, Pending>) {
  fallback = all;
  try {
    sessionStorage.setItem(NAME, JSON.stringify(all));
  } catch {
    // The copy in memory still protects retries until the page is reloaded.
  }
}

/** Identifies one exact call. A change to any part is a different intent. */
export const intentOf = (repId: string, input: DialInput) => JSON.stringify([repId, input]);

export const findPending = (intent: string): Pending | undefined => read()[intent];

export const latestPending = (): Pending | undefined => Object.values(read()).at(-1);

export const savePending = (pending: Pending) =>
  write({ ...read(), [intentOf(pending.repId, pending.input)]: pending });

export function clearPending(intent: string) {
  const all = { ...read() };
  delete all[intent];
  write(all);
}
