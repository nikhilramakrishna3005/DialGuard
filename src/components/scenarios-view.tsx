"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import type { Outcome } from "@/engine";
import { api } from "@/ui/api";
import { decisiveExemptions, exemptionNote, explanation, hasLimitedCoverage, HEADLINES } from "@/ui/explain";
import { effectiveAt, formatPhone, formatWhen, stateName, SUBJECTS } from "@/ui/format";
import { findCall, type Scenario, type ScenarioCall, SCENARIOS } from "@/ui/scenarios";
import { useSession } from "@/ui/session";
import { useResource } from "@/ui/use-resource";
import { ArrowIcon, OutcomeIcon } from "./icons";
import { RaceScenario } from "./race-scenario";

const RACE = { id: "race", title: "Two reps, one attempt left" };

export function ScenariosView() {
  const [selected, setSelected] = useState(SCENARIOS[0].id);
  const scenario = SCENARIOS.find((s) => s.id === selected);
  return (
    <>
      <h1 className="font-display text-[40px] font-medium leading-[1.02] tracking-[-0.035em] sm:text-[60px]">
        See why a call <span className="text-leaf">passes or stops.</span>
      </h1>
      <div className="mt-9 grid gap-x-14 gap-y-8 lg:mt-12 lg:grid-cols-[19rem_minmax(0,1fr)]">
        <div role="group" aria-label="Scenarios" className="flex gap-2 max-lg:-mx-5 max-lg:snap-x max-lg:scroll-px-5 max-lg:overflow-x-auto max-lg:px-5 max-lg:pb-2 sm:max-lg:-mx-8 sm:max-lg:scroll-px-8 sm:max-lg:px-8 lg:flex-col lg:gap-1">
          {[...SCENARIOS, RACE].map(({ id, title }) => (
            <button
              key={id}
              type="button"
              aria-pressed={id === selected}
              onClick={() => setSelected(id)}
              className={`shrink-0 snap-start rounded-2xl px-5 py-3.5 text-left text-[17px] font-semibold transition-colors ${id === selected ? "bg-ink text-white" : "text-soft hover:bg-sage hover:text-ink max-lg:bg-sage"}`}
            >
              {title}
            </button>
          ))}
        </div>
        <div className="min-w-0">
          {scenario ? <PreviewScenario key={scenario.id} scenario={scenario} /> : <RaceScenario title={RACE.title} />}
        </div>
      </div>
    </>
  );
}

function PreviewScenario({ scenario }: { scenario: Scenario }) {
  return (
    <section aria-labelledby="scenario">
      <h2 id="scenario" className="max-w-2xl font-display text-[28px] font-medium leading-[1.15] tracking-[-0.025em] text-balance sm:text-[34px]">
        {scenario.question}
      </h2>
      <p className="mt-3 text-soft">Live previews from the rules engine, at a simulated time. Nothing is saved.</p>
      <div className={`mt-7 grid gap-4 md:grid-cols-2 ${scenario.calls.length === 3 ? "xl:grid-cols-3" : ""}`}>
        {scenario.calls.map((call) => <ScenarioResult key={call.label} call={call} />)}
      </div>
    </section>
  );
}

const FIELDS: Record<Outcome, string> = {
  allowed: "bg-pass text-white",
  blocked: "bg-stop text-white",
  review_required: "bg-hold text-ink",
};

function ScenarioResult({ call }: { call: ScenarioCall }) {
  const router = useRouter();
  const { reps, contacts, update } = useSession();
  const found = findCall(call, reps, contacts);
  const when = { mode: "chosen" as const, date: call.date, time: call.time };
  const result = useResource(found && call.label, (signal) =>
    api.preview(
      found!.rep.id,
      {
        contactId: found!.contact.id,
        phoneNumberId: found!.phone.id,
        subject: call.subject,
        effectiveAt: effectiveAt(when, found!.phone.tzCandidates[0]),
      },
      signal,
    ),
  );

  if (!found) {
    return <p className="rounded-[28px] bg-sage p-7 text-soft">This scenario needs the demo data. Run npm run db:seed.</p>;
  }
  const { rep, contact, phone } = found;
  const { data, error } = result;
  const [exemption] = data?.outcome === "allowed" ? decisiveExemptions(data.evidence) : [];
  return (
    <article className={`flex min-h-[21rem] flex-col md:min-h-[25rem] rounded-[28px] p-6 transition-colors duration-300 sm:p-7 ${data ? `on-color ${FIELDS[data.outcome]}` : "bg-sage"}`}>
      <h3 className="text-[19px] font-semibold leading-snug">{call.label}</h3>
      <p className="mt-1.5 text-[15px] leading-snug">
        {contact.name}, {stateName(contact.state)}
        <span className="block">{formatPhone(phone.e164)} · {SUBJECTS[call.subject].toLowerCase()}</span>
        <span className="block">{formatWhen(when)}</span>
      </p>
      <div role="status" className="mt-auto pt-10">
        {data ? (
          <div className="animate-rise">
            <span className="grid size-12 place-items-center rounded-full bg-white text-ink">
              <OutcomeIcon outcome={data.outcome} className="size-7" />
            </span>
            <p className="mt-4 font-display text-[36px] font-medium leading-none tracking-[-0.03em]">{HEADLINES[data.outcome]}</p>
            <p className="mt-3 text-[17px] leading-snug">
              {exemption ? exemptionNote(exemption) : data.outcome === "allowed" ? "Every check passed at this time." : explanation(data.outcome, data.message)}
            </p>
            {hasLimitedCoverage(data.evidence) && <p className="mt-2 text-[15px]">{stateName(contact.state)} law isn’t checked.</p>}
          </div>
        ) : error ? (
          <>
            <p className="text-lg">{error.message}</p>
            <button type="button" onClick={result.retry} className="mt-3 font-semibold underline underline-offset-4">Try again</button>
          </>
        ) : (
          <p className="animate-breathe font-display text-[36px] font-medium tracking-[-0.03em] text-leaf">Checking…</p>
        )}
      </div>
      <button
        type="button"
        onClick={() => {
          update({ repId: rep.id, contactId: contact.id, phoneNumberId: phone.id, subject: call.subject, when });
          router.push("/");
        }}
        className="mt-6 inline-flex items-center gap-2 self-start rounded-lg font-semibold underline decoration-current/50 underline-offset-4 hover:decoration-current"
      >
        Open in Dial <ArrowIcon className="size-4.5" />
      </button>
    </article>
  );
}
