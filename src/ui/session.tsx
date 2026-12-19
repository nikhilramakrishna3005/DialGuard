"use client";

import { createContext, type ReactNode, useContext, useState } from "react";

import { demoContacts } from "@/demo/data";
import type { Subject } from "@/engine";
import { api, type ApiError, type ContactSummary, type DemoRep } from "./api";
import type { When } from "./format";
import { latestPending } from "./pending";
import { useResource } from "./use-resource";

/** The call being set up on the Dial screen. Kept while moving between screens. */
export type Draft = {
  repId: string;
  contactId: string;
  phoneNumberId: string;
  subject: Subject;
  when: When;
};

type Session = {
  reps: DemoRep[];
  contacts: ContactSummary[];
  draft: Draft;
  update: (change: Partial<Draft>) => void;
  /** Loads contacts again, for example after an opt-out. */
  refreshContacts: () => void;
};

type Value =
  | { status: "ready"; session: Session }
  | { status: "loading" }
  | { status: "error"; error: ApiError; retry: () => void };

// Starts in Oklahoma, which has modeled state rules. Texas coverage is limited.
const FIRST_PROSPECT = demoContacts.okCold.name;

const SessionContext = createContext<Value>({ status: "loading" });

export function SessionProvider({ children }: { children: ReactNode }) {
  const [changes, setChanges] = useState<Partial<Draft>>({});
  // After a reload, reopen the call whose answer never arrived.
  const [unanswered] = useState(latestPending);
  // Reps and contacts belong to one organization, so any of its reps can load
  // them, and switching reps doesn't reload anything.
  const loaded = useResource("session", async (signal) => {
    const { reps } = await api.reps(signal);
    if (reps.length === 0) return { reps, contacts: [] };
    const { contacts } = await api.contacts(reps[0].id, signal);
    return { reps, contacts };
  });

  let value: Value = { status: "loading" };
  if (loaded.error) {
    value = { status: "error", error: loaded.error, retry: loaded.retry };
  } else if (loaded.data) {
    const { reps, contacts } = loaded.data;
    const known =
      unanswered &&
      reps.some((r) => r.id === unanswered.repId) &&
      contacts.some((c) => c.id === unanswered.input.contactId);
    const wanted: Partial<Draft> = {
      ...(known && { ...unanswered.input, repId: unanswered.repId, when: unanswered.when }),
      ...changes,
    };
    const contact =
      contacts.find((c) => c.id === wanted.contactId) ??
      contacts.find((c) => c.name === FIRST_PROSPECT) ??
      contacts[0];
    const phone = contact?.phones.find((p) => p.id === wanted.phoneNumberId) ?? contact?.phones[0];
    value = {
      status: "ready",
      session: {
        reps,
        contacts,
        draft: {
          repId: wanted.repId ?? reps[0]?.id,
          contactId: contact?.id,
          phoneNumberId: phone?.id,
          subject: wanted.subject ?? "final_expense",
          when: wanted.when ?? { mode: "now" },
        },
        update: (change) => setChanges((current) => ({ ...current, ...change })),
        refreshContacts: loaded.refresh,
      },
    };
  }
  return <SessionContext value={value}>{children}</SessionContext>;
}

export const useSessionState = () => useContext(SessionContext);

/** For components inside <Ready>, where the session has loaded. */
export function useSession(): Session {
  const value = useContext(SessionContext);
  if (value.status !== "ready") throw new Error("The session has not loaded");
  return value.session;
}
