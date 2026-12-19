"use client";

import type { ReactNode } from "react";

import type { Evidence, Outcome } from "@/engine";
import {
  callingHours,
  decisiveExemptions,
  exemptionNote,
  explanation,
  formatClock,
  HEADLINES,
  type HoursView,
  nextStep,
} from "@/ui/explain";
import { formatDay, formatTime, formatTimes } from "@/ui/format";
import { ArrowIcon, OutcomeIcon } from "./icons";

const FIELDS: Record<Outcome, string> = {
  allowed: "bg-pass text-white",
  blocked: "bg-stop text-white",
  review_required: "bg-hold text-ink",
};

export type Result = {
  outcome: Outcome;
  message: string;
  nextCheckAt: string | null;
  effectiveAt: string;
  simulatedTime: boolean;
  evidence: Evidence[];
};

type Props = {
  result: Result;
  zones: string[];
  /** Says whether this was saved, for example "Preview". */
  status: string;
  children?: ReactNode;
  onTryTime?: (iso: string) => void;
};

/** The answer, large enough to read at a glance. */
export function DecisionPanel({ result, zones, status, children, onTryTime }: Props) {
  const { outcome, evidence, nextCheckAt } = result;
  const step = nextStep(outcome, evidence);
  const [exemption] = outcome === "allowed" ? decisiveExemptions(evidence) : [];
  const hours = callingHours(evidence);
  return (
    <section aria-label="Decision" className={`on-color animate-rise rounded-[32px] p-6 text-pretty sm:px-10 sm:py-8 ${FIELDS[outcome]}`}>
      <div role="status">
        <div className="flex items-start justify-between gap-4">
          <span className="grid size-12 place-items-center rounded-full bg-white text-ink sm:size-14">
            <OutcomeIcon outcome={outcome} className="size-7 sm:size-8" />
          </span>
          <p className="pt-1 text-right text-[15px] font-medium">{status}</p>
        </div>
        <h2 className="mt-5 font-display text-[44px] font-medium leading-[1.02] tracking-[-0.035em] sm:text-[62px]">
          {HEADLINES[outcome]}
        </h2>
        <p className="mt-3 max-w-2xl text-lg leading-snug sm:text-[22px]">{explanation(outcome, result.message)}</p>
        {exemption && (
          <p className="mt-3 max-w-2xl text-[17px] leading-snug">
            {exemptionNote(exemption)}
          </p>
        )}
        {step && <p className="mt-4 max-w-2xl text-[17px] font-semibold leading-snug">{step}</p>}
      </div>
      {nextCheckAt && (
        <p className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-[17px] font-semibold">
          <span>Next time to check: {nextTime(nextCheckAt, zones)}</span>
          {onTryTime && (
            <button
              type="button"
              onClick={() => onTryTime(nextCheckAt)}
              className="inline-flex items-center gap-1.5 rounded-lg underline decoration-current/50 underline-offset-4 hover:decoration-current"
            >
              Preview that time <ArrowIcon className="size-4.5" />
            </button>
          )}
        </p>
      )}
      <p className="mt-6 text-[16px]">
        Checked for <strong className="font-semibold">{formatTimes(result.effectiveAt, zones)}, {formatDay(result.effectiveAt, zones[0])}</strong>, their time
        {result.simulatedTime ? " · simulated time" : " · current-time simulation"}
      </p>
      {hours && <DayBar {...hours} />}
      {children && <div className="mt-6">{children}</div>}
    </section>
  );
}

/** Rounded up, because the engine can return a moment just after a minute. */
function nextTime(iso: string, zones: string[]) {
  const rounded = new Date(Math.ceil(Date.parse(iso) / 60_000) * 60_000).toISOString();
  return `${formatTime(rounded, zones[0])}, ${formatDay(rounded, zones[0])}, their time`;
}

const DAY = 24 * 60;
const percent = (minute: number) => `${(minute / DAY) * 100}%`;

/** The prospect's day: the hours configured for this call, and where it falls. */
function DayBar({ opens, closes, now, setBy, unconfirmed }: HoursView) {
  return (
    <figure className="mt-5 max-w-3xl">
      <div className="relative h-3 rounded-full bg-current/20" aria-hidden="true">
        <div className="absolute inset-y-0 rounded-full bg-current/65" style={{ left: percent(opens), right: percent(DAY - closes) }} />
        {now.map((minute) => (
          <span
            key={minute}
            className="absolute top-1/2 size-7 -translate-x-1/2 -translate-y-1/2 rounded-full border-[5px] border-white bg-ink shadow-md transition-[left] duration-500"
            style={{ left: percent(minute) }}
          />
        ))}
      </div>
      <figcaption className="mt-3.5 text-[15px] leading-snug">
        <strong className="font-semibold">{setBy.map((name) => name.replace(/ calling hours$/, "")).join(" and ")} calling hours: {formatClock(opens)} to {formatClock(closes)}.</strong>{" "}
        {unconfirmed && "We couldn’t confirm whether this rule applies. "}
        Set by this demo’s policies for this call, not a general legal window.
      </figcaption>
    </figure>
  );
}

/** Keeps the space while a new answer loads. Never shows the previous one. */
export function CheckingPanel() {
  return (
    <section aria-label="Decision" className="min-h-[25rem] rounded-[32px] bg-sage p-6 sm:px-10 sm:py-8">
      <div role="status">
        <span className="block size-14 animate-breathe rounded-full bg-white" />
        <p className="mt-5 font-display text-[44px] font-medium leading-[1.02] tracking-[-0.035em] text-leaf sm:text-[62px]">Checking…</p>
      </div>
    </section>
  );
}

/** Deliberately not green, red or amber: there is no answer. */
export function NoAnswerPanel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label="Decision" className="min-h-[25rem] rounded-[32px] border-2 border-ink/15 bg-white p-6 sm:px-10 sm:py-8">
      <h2 className="font-display text-[40px] font-medium leading-[1.05] tracking-[-0.03em] sm:text-[52px]">{title}</h2>
      <div className="mt-4 max-w-2xl">{children}</div>
    </section>
  );
}
