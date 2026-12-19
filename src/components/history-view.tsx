"use client";

import { useState } from "react";

import type { Outcome } from "@/engine";
import { api, ApiError, type History, type Snapshots } from "@/ui/api";
import { explanation, HEADLINES } from "@/ui/explain";
import { formatDay, formatPhone, formatTime, formatTimes, stateName, SUBJECTS } from "@/ui/format";
import { useSession } from "@/ui/session";
import { useResource } from "@/ui/use-resource";
import { CheckList, checkSummary } from "./checks";
import { ChevronIcon, OutcomeIcon, SearchIcon } from "./icons";
import { Button, ErrorNote, InlineSelect } from "./primitives";

type Entry = History["decisions"][number];

const FILTERS: { value: Outcome | ""; label: string }[] = [
  { value: "", label: "All" },
  { value: "allowed", label: "Passed" },
  { value: "blocked", label: "Blocked" },
  { value: "review_required", label: "Review" },
];

export function HistoryView() {
  const { reps, draft } = useSession();
  const [search, setSearch] = useState("");
  const [outcome, setOutcome] = useState<Outcome | "">("");
  const [repId, setRepId] = useState("");

  const query = new URLSearchParams();
  if (search.trim()) query.set("search", search.trim());
  if (outcome) query.set("outcome", outcome);
  if (repId) query.set("repId", repId);
  const filtered = query.size > 0;

  return (
    <>
      <h1 className="font-display text-[40px] font-medium leading-[1.02] tracking-[-0.035em] sm:text-[60px]">
        Every decision, <span className="whitespace-nowrap text-leaf">and why.</span>
      </h1>
      <div role="search" aria-label="Filter history" className="mt-8 flex flex-wrap items-center gap-x-4 gap-y-3 sm:mt-10">
        <label className="relative min-w-60 flex-1 max-sm:basis-full sm:max-w-xs">
          <span className="sr-only">Search by prospect name</span>
          <SearchIcon className="pointer-events-none absolute left-4 top-1/2 size-5 -translate-y-1/2 text-leaf" />
          <input
            type="search"
            value={search}
            maxLength={80}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search by name"
            className="h-12 w-full rounded-2xl bg-sage pl-12 pr-4 placeholder:text-soft"
          />
        </label>
        <div role="group" aria-label="Outcome" className="flex rounded-2xl bg-sage p-1 max-sm:w-full">
          {FILTERS.map(({ value, label }) => (
            <button
              key={label}
              type="button"
              aria-pressed={outcome === value}
              onClick={() => setOutcome(value)}
              className={`h-10 flex-1 rounded-xl px-2 text-[15px] sm:px-4 font-semibold transition-colors ${outcome === value ? "bg-white shadow-sm" : "text-soft hover:text-ink"}`}
            >
              {label}
            </button>
          ))}
        </div>
        <InlineSelect label="Representative" value={repId} onChange={(e) => setRepId(e.target.value)} className="h-12 rounded-2xl!">
          <option value="">Every rep</option>
          {reps.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
        </InlineSelect>
      </div>
      <Results
        key={query.toString()}
        query={query.toString()}
        actingRep={draft.repId}
        filtered={filtered}
        onClear={() => {
          setSearch("");
          setOutcome("");
          setRepId("");
        }}
      />
    </>
  );
}

type ResultsProps = { query: string; actingRep: string; filtered: boolean; onClear: () => void };

function Results({ query, actingRep, filtered, onClear }: ResultsProps) {
  const first = useResource(`history ${query}`, async (signal) => {
    // Waits for a pause in typing. A newer search cancels this one.
    if (query) await new Promise((resolve) => setTimeout(resolve, 250));
    return api.history(actingRep, new URLSearchParams(query), signal);
  });
  const [older, setOlder] = useState<History[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);

  if (first.error) {
    return (
      <div className="mt-12">
        <ErrorNote error={first.error} />
        <Button onClick={first.retry} className="mt-5">Try again</Button>
      </div>
    );
  }
  if (!first.data) {
    return (
      <div role="status" className="mt-8 animate-breathe space-y-3">
        <span className="sr-only">Loading history</span>
        {[0, 1, 2, 3].map((i) => <div key={i} className="h-[76px] rounded-2xl bg-sage" />)}
      </div>
    );
  }

  const pages = [first.data, ...older];
  const entries = pages.flatMap((page) => page.decisions);
  if (entries.length === 0) {
    return (
      <div className="mt-14 max-w-md">
        <h2 className="font-display text-[30px] font-medium tracking-[-0.025em]">{filtered ? "Nothing matches" : "No decisions yet"}</h2>
        <p className="mt-2 text-lg text-soft">
          {filtered ? "Try a different name or filter." : "Simulate a call from the Dial screen, and it will show up here."}
        </p>
        {filtered && <Button look="quiet" onClick={onClear} className="mt-6">Clear filters</Button>}
      </div>
    );
  }

  async function loadMore() {
    setLoading(true);
    setError(null);
    try {
      const next = new URLSearchParams(query);
      next.set("before", entries[entries.length - 1].decisionId);
      const page = await api.history(actingRep, next);
      setOlder((current) => [...current, page]);
    } catch (reason) {
      setError(reason instanceof ApiError ? reason : new ApiError("unknown", "Something went wrong.", true));
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="mt-8">
      <ul aria-label="Decisions" className="divide-y divide-line border-y border-line">
        {entries.map((entry) => <HistoryRow key={entry.decisionId} entry={entry} actingRep={actingRep} />)}
      </ul>
      {error && <div className="mt-5"><ErrorNote error={error} /></div>}
      {pages[pages.length - 1].hasMore && (
        <Button look="quiet" onClick={loadMore} disabled={loading} className="mt-7">
          {loading ? "Loading…" : error ? "Try again" : "Show older"}
        </Button>
      )}
    </div>
  );
}

const DISCS: Record<Outcome, string> = {
  allowed: "bg-pass text-white",
  blocked: "bg-stop text-white",
  review_required: "bg-hold text-ink",
};

function HistoryRow({ entry, actingRep }: { entry: Entry; actingRep: string }) {
  const zone = entry.phone.tzCandidates[0];
  return (
    <li>
      <details className="group/row">
        <summary className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-4 rounded-xl py-4 sm:gap-x-5 lg:grid-cols-[auto_minmax(0,1.3fr)_minmax(0,1.1fr)_minmax(0,0.8fr)_auto]">
          <span className={`grid size-11 place-items-center rounded-full ${DISCS[entry.outcome]}`}>
            <OutcomeIcon outcome={entry.outcome} className="size-6" />
          </span>
          <span className="min-w-0">
            <span className="block truncate text-[18px] font-semibold">{entry.contact.name}</span>
            <span className="block truncate text-soft">{HEADLINES[entry.outcome]} · {entry.rep}</span>
            <span className="block text-[15px] text-soft lg:hidden">
              {formatTimes(entry.effectiveAt, entry.phone.tzCandidates)}, {formatDay(entry.effectiveAt, zone)}
              <span className={`block ${entry.simulatedTime ? "text-hold-ink" : ""}`}>{entry.simulatedTime ? "Simulated time" : "Current-time simulation"}</span>
            </span>
          </span>
          <span className="min-w-0 max-lg:hidden">
            <span className="block">{formatTimes(entry.effectiveAt, entry.phone.tzCandidates)}, {formatDay(entry.effectiveAt, zone)}</span>
            <span className="block text-[15px] text-soft">{entry.simulatedTime ? <span className="text-hold-ink">Simulated time</span> : "Current-time simulation"}</span>
          </span>
          <span className="text-soft max-lg:hidden">{entry.attemptId ? "Attempt reserved" : "No attempt used"}</span>
          <ChevronIcon className="size-6 text-leaf transition-transform group-open/row:rotate-180" />
        </summary>
        <RowDetails entry={entry} actingRep={actingRep} />
      </details>
    </li>
  );
}

const LAYERS = { mandatory: "mandatory", statutory: "statutory", agency: "agency" };

function RowDetails({ entry, actingRep }: { entry: Entry; actingRep: string }) {
  const zone = entry.phone.tzCandidates[0];
  const facts: [string, string][] = [
    ["Call", `${entry.rep} to ${formatPhone(entry.phone.e164)}, ${stateName(entry.contact.state)}, about ${SUBJECTS[entry.subject].toLowerCase()}`],
    ["Checked for", `${formatTimes(entry.effectiveAt, entry.phone.tzCandidates)}, ${formatDay(entry.effectiveAt, zone)}, their time${entry.simulatedTime ? " (simulated time)" : " (current-time simulation)"}`],
    ["Decided at", `${formatTime(entry.processedAt, zone)}, ${formatDay(entry.processedAt, zone)}, their time (server clock)`],
    ["Attempt", entry.attemptId ? `One simulated attempt, ${entry.attemptStatus}` : "None reserved"],
    ["Policies", entry.policies.map((p) => `${LAYERS[p.layer]} v${p.version}`).sort().join(", ")],
    ["Engine", `Version ${entry.engineVersion} · decision #${entry.opSeq} for this prospect`],
  ];
  return (
    <div className="pb-9 pt-2 lg:pl-16">
      <p className="max-w-2xl text-[19px] leading-snug">{explanation(entry.outcome, entry.message)}</p>
      <dl className="mt-5 grid max-w-3xl gap-x-6 gap-y-2.5 sm:grid-cols-[8rem_1fr]">
        {facts.map(([term, text]) => (
          <div key={term} className="contents">
            <dt className="text-soft max-sm:-mb-2">{term}</dt>
            <dd className="first-letter:uppercase">{text}</dd>
          </div>
        ))}
      </dl>
      {entry.problems.length > 0 && (
        <p className="mt-5 max-w-2xl rounded-2xl bg-hold-soft px-5 py-3.5 text-hold-ink">
          The setup had problems: {entry.problems.join("; ")}.
        </p>
      )}
      <h2 className="mt-8 font-display text-[22px] font-medium tracking-[-0.02em]">Checks</h2>
      <p className="mb-2 text-soft">{checkSummary(entry.evidence)}</p>
      <div className="max-w-3xl border-t border-line"><CheckList evidence={entry.evidence} /></div>
      <StoredRecord decisionId={entry.decisionId} actingRep={actingRep} />
    </div>
  );
}

/** Loaded only when opened. Shows the stored snapshots as they are. */
function StoredRecord({ decisionId, actingRep }: { decisionId: string; actingRep: string }) {
  const [opened, setOpened] = useState(false);
  const [view, setView] = useState<keyof Snapshots>("inputSnapshot");
  const snapshots = useResource(opened ? decisionId : null, (signal) => api.snapshots(actingRep, decisionId, signal));
  return (
    <details className="group/stored mt-4 max-w-3xl" onToggle={(e) => e.currentTarget.open && setOpened(true)}>
      <summary className="inline-flex items-center gap-2 rounded-lg py-2 font-semibold text-pass">
        Technical record
        <ChevronIcon className="size-5 transition-transform group-open/stored:rotate-180" />
      </summary>
      <p className="mt-1 text-soft">The exact facts and policy versions saved with this decision. Together they reproduce it.</p>
      <div role="group" aria-label="Snapshot" className="mt-4 flex gap-2">
        {([["inputSnapshot", "Inputs"], ["policySnapshot", "Policies"]] as const).map(([value, label]) => (
          <button
            key={value}
            type="button"
            aria-pressed={view === value}
            onClick={() => setView(value)}
            className={`rounded-xl px-4 py-2 text-[15px] font-semibold ${view === value ? "bg-ink text-white" : "bg-sage hover:bg-line"}`}
          >
            {label}
          </button>
        ))}
      </div>
      {snapshots.error ? (
        <div className="mt-4">
          <ErrorNote error={snapshots.error} />
          <button type="button" onClick={snapshots.retry} className="mt-2 font-semibold text-pass underline underline-offset-4">Try again</button>
        </div>
      ) : (
        <pre tabIndex={0} aria-label="Snapshot contents" className="mt-4 max-h-96 overflow-auto rounded-2xl bg-ink p-5 text-[13px] leading-relaxed text-[#dcebe0]">
          {snapshots.data ? JSON.stringify(snapshots.data[view], null, 2) : "Loading…"}
        </pre>
      )}
    </details>
  );
}
