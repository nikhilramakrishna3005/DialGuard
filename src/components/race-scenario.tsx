"use client";

import { useState } from "react";

import type { ContactKey } from "@/demo/data";
import { api, ApiError, type Decision } from "@/ui/api";
import { explanation, HEADLINES } from "@/ui/explain";
import { effectiveAt, formatDay, formatPhone, nextWeekday } from "@/ui/format";
import { findCall } from "@/ui/scenarios";
import { useSession } from "@/ui/session";
import { OutcomeIcon } from "./icons";
import { Button } from "./primitives";

type Lane = { decision?: Decision; error?: ApiError; ms?: number };
type Run = {
  day: string;
  step: "reserving" | "racing" | "done";
  first?: Decision;
  lanes: [Lane, Lane];
  error?: ApiError;
};

// Texas prospects, because the agency's limit of two calls a day decides there.
const CANDIDATES: ContactKey[] = ["txCold", "txCalledTwice", "txNumberOptedOut"];
const TIME = "10:00";
/** No seeded call is later than this, so the first run uses December 16. */
const EARLIEST = "2026-12-15T18:00:00Z";

const asApiError = (reason: unknown) =>
  reason instanceof ApiError ? reason : new ApiError("unknown", "Something went wrong.", true);

/**
 * Sends real authorizations. Every run uses a simulated day on which the
 * prospect has no attempts yet, so there is always exactly one left to race for.
 */
export function RaceScenario({ title }: { title: string }) {
  const { reps, contacts } = useSession();
  const [run, setRun] = useState<Run | null>(null);

  const options = CANDIDATES.flatMap((contact) => {
    const ana = findCall({ rep: "ana", contact, phone: 0 }, reps, contacts);
    const ben = findCall({ rep: "ben", contact, phone: 0 }, reps, contacts);
    const optedOut = ana?.contact.optOuts.some((o) => o.scope === "contact" || o.phoneNumberId === ana.phone.id);
    return ana && ben && !optedOut ? [{ ana: ana.rep, ben: ben.rep, contact: ana.contact, phone: ana.phone }] : [];
  });
  const setup = options[0];
  if (!setup) {
    return (
      <p className="text-lg text-soft">
        Every prospect this demo can use has opted out, so there is nobody to call. That’s the rule working.
      </p>
    );
  }
  const { ana, ben, contact, phone } = setup;
  const zone = phone.tzCandidates[0];
  const running = run !== null && run.step !== "done";

  async function start() {
    const empty: Run = { day: "", step: "reserving", lanes: [{}, {}] };
    setRun(empty);
    let state = empty;
    const set = (change: Partial<Run>) => {
      state = { ...state, ...change };
      setRun(state);
    };
    try {
      // Choose a day after every attempt this prospect already has.
      const { attempts } = await api.activity(ana.id, contact.id);
      const latest = [EARLIEST, ...attempts.map((a) => a.effectiveAt)].sort().at(-1)!;
      const day = nextWeekday(latest, zone);
      const input = {
        contactId: contact.id,
        phoneNumberId: phone.id,
        subject: "final_expense" as const,
        effectiveAt: effectiveAt({ mode: "chosen", date: day, time: TIME }, zone),
      };
      set({ day: input.effectiveAt });
      const first = await api.authorize(ana.id, input, crypto.randomUUID());
      if (first.outcome !== "allowed") {
        set({ first, step: "done" });
        return;
      }
      set({ first, step: "racing" });

      const send = async (repId: string, index: 0 | 1) => {
        const started = performance.now();
        const lane: Lane = await api.authorize(repId, input, crypto.randomUUID()).then(
          (decision) => ({ decision }),
          (reason: unknown) => ({ error: asApiError(reason) }),
        );
        lane.ms = Math.round(performance.now() - started);
        const lanes: Run["lanes"] = [...state.lanes];
        lanes[index] = lane;
        set({ lanes });
      };
      // Both requests leave the browser together.
      await Promise.all([send(ana.id, 0), send(ben.id, 1)]);
      set({ step: "done" });
    } catch (reason) {
      set({ step: "done", error: asApiError(reason) });
    }
  }

  return (
    <section aria-labelledby="scenario">
      <h2 id="scenario" className="max-w-2xl font-display text-[28px] font-medium leading-[1.15] tracking-[-0.025em] text-balance sm:text-[34px]">
        {contact.name} can get two calls a day. One is used. Ana and Ben both press call at once.
      </h2>
      <p className="mt-3 max-w-2xl text-soft">
        <strong className="font-semibold text-ink">This one saves results.</strong> It reserves simulated
        attempts and adds three decisions to History. Each run uses a new simulated day.
      </p>

      <div className="mt-7 rounded-[28px] bg-sage p-6 sm:p-8">
        <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-5">
          <div role="status" className="text-[17px] leading-snug">
            <p className="font-semibold">{headline(run, title)}</p>
            <p className="text-soft">
              {formatPhone(phone.e164)}
              {run?.day && ` · 10:00 AM, ${formatDay(run.day, zone)}, simulated`}
            </p>
          </div>
          <Button onClick={start} disabled={running} className="max-sm:w-full">
            {running ? "Running…" : run ? "Run it again" : "Send both calls"}
          </Button>
        </div>

        <div className="mt-7 grid gap-4 md:grid-cols-2">
          <LaneResult name={ana.name} lane={run?.lanes[0]} racing={run?.step === "racing"} />
          <LaneResult name={ben.name} lane={run?.lanes[1]} racing={run?.step === "racing"} />
        </div>
        {run?.error && <p role="alert" className="mt-5 text-lg">{run.error.message} Run it again to start over.</p>}
      </div>
      {run?.step === "done" && run.lanes.every((l) => l.decision) && <Outcome run={run} names={[ana.name, ben.name]} />}
    </section>
  );
}

function headline(run: Run | null, title: string) {
  if (!run) return title;
  if (run.step === "reserving") return "Using the first attempt…";
  if (run.step === "racing") return "Both requests sent…";
  if (run.error) return "The run didn’t finish";
  return run.first?.outcome === "allowed" ? "Both requests answered" : "The first call didn’t pass, so there was no race";
}

function LaneResult({ name, lane, racing }: { name: string; lane?: Lane; racing: boolean }) {
  const { decision, error, ms } = lane ?? {};
  const tone = !decision ? "bg-white" : decision.outcome === "allowed" ? "bg-pass text-white" : decision.outcome === "blocked" ? "bg-stop text-white" : "bg-hold text-ink";
  return (
    <div aria-label={`${name}’s request`} role="group" className={`flex min-h-56 flex-col rounded-3xl p-6 transition-colors duration-300 ${tone}`}>
      <p className="flex items-baseline justify-between gap-3 font-semibold">
        {name}
        {ms !== undefined && <span className="text-[15px] font-normal">answered in {ms} ms</span>}
      </p>
      <div className="mt-auto pt-8">
        {decision ? (
          <div className="animate-rise">
            <span className="grid size-11 place-items-center rounded-full bg-white text-ink">
              <OutcomeIcon outcome={decision.outcome} className="size-6" />
            </span>
            <p className="mt-3 font-display text-[32px] font-medium leading-none tracking-[-0.03em]">{HEADLINES[decision.outcome]}</p>
            <p className="mt-2 leading-snug">
              {decision.attemptId ? "Got the last attempt." : explanation(decision.outcome, decision.message)}
            </p>
          </div>
        ) : error ? (
          <p className="text-lg">{error.message}</p>
        ) : (
          <p className={`text-lg text-soft ${racing ? "animate-breathe" : ""}`}>{racing ? "Waiting for an answer…" : "Ready"}</p>
        )}
      </div>
    </div>
  );
}

/** Describes what really happened, whatever it was. */
function Outcome({ run, names }: { run: Run; names: [string, string] }) {
  const decisions = run.lanes.map((lane, i) => ({ name: names[i], ...lane.decision! }));
  const reserved = decisions.filter((d) => d.attemptId);
  const order = [...decisions].sort((a, b) => a.opSeq - b.opSeq);
  return (
    <p className="mt-6 max-w-2xl animate-rise text-[17px] leading-relaxed">
      {reserved.length === 1
        ? "One attempt was left, and one was given out. "
        : `${reserved.length} attempts were given out in this race. `}
      <span className="text-soft">
        The database handled {order[0].name} first (#{order[0].opSeq}), then {order[1].name} (#{order[1].opSeq}). The
        prospect is locked while each request is decided, so two reps can’t both take the last one.
      </span>
    </p>
  );
}
