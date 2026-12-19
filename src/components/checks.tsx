import type { Evidence } from "@/engine";
import { checkName, type CheckStatus, checkStatus, plain, sortChecks } from "@/ui/explain";
import { CheckIcon, ChevronIcon, CrossIcon, MinusIcon, OutwardIcon, QuestionIcon } from "./icons";

const LOOKS: Record<CheckStatus, { Icon: typeof CheckIcon; className: string }> = {
  Blocked: { Icon: CrossIcon, className: "bg-stop text-white" },
  "Needs review": { Icon: QuestionIcon, className: "bg-hold text-ink" },
  Exempt: { Icon: CheckIcon, className: "bg-white text-pass ring-2 ring-inset ring-pass" },
  Limited: { Icon: MinusIcon, className: "bg-hold-soft text-hold-ink" },
  Passed: { Icon: CheckIcon, className: "bg-pass text-white" },
  "Doesn’t apply": { Icon: MinusIcon, className: "bg-sage text-soft" },
};

const LAYERS = { mandatory: "Mandatory", statutory: "Statutory", agency: "Agency" };

/** Counts such as "8 passed, 2 exempt", from the real evidence. */
export function checkSummary(evidence: Evidence[]): string {
  const counts = new Map<CheckStatus, number>();
  for (const e of sortChecks(evidence)) {
    counts.set(checkStatus(e), (counts.get(checkStatus(e)) ?? 0) + 1);
  }
  return [...counts]
    .map(([status, n]) =>
      status === "Doesn’t apply"
        ? `${n} not applicable`
        : status === "Needs review"
          ? `${n} to review`
          : `${n} ${status.toLowerCase()}`,
    )
    .join(", ");
}

export function CheckList({ evidence }: { evidence: Evidence[] }) {
  return (
    <ul className="divide-y divide-line">
      {sortChecks(evidence).map((check) => {
        const status = checkStatus(check);
        const { Icon, className } = LOOKS[status];
        return (
          <li key={check.ruleKey}>
            <details className="group/check">
              <summary className="flex items-center gap-4 rounded-xl py-3.5">
                <span className={`grid size-7 shrink-0 place-items-center rounded-full ${className}`}>
                  <Icon className="size-4" />
                </span>
                <span className="min-w-0 flex-1 font-semibold">{checkName(check)}</span>
                <span className="text-[15px] text-soft">{status}</span>
                <ChevronIcon className="size-5 text-leaf transition-transform group-open/check:rotate-180" />
              </summary>
              <CheckDetails check={check} />
            </details>
          </li>
        );
      })}
    </ul>
  );
}

function CheckDetails({ check }: { check: Evidence }) {
  const rows: [string, string][] = [
    ["What was checked", plain(check.detail)],
    ["Does it apply?", plain(check.applicabilityDetail)],
  ];
  if (check.interpretationNote) rows.push(["Note", check.interpretationNote]);
  return (
    <dl className="grid gap-x-6 gap-y-3 pb-6 text-[15px] leading-relaxed sm:pl-11 sm:grid-cols-[9.5rem_1fr]">
      {rows.map(([term, text]) => (
        <div key={term} className="contents">
          <dt className="text-soft max-sm:-mb-2.5">{term}</dt>
          <dd className="break-words">{text}</dd>
        </div>
      ))}
      <dt className="text-soft max-sm:-mb-2.5">Source</dt>
      <dd>
        {check.citation.url ? (
          <a href={check.citation.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium text-pass underline decoration-pass/40 underline-offset-4 hover:decoration-pass">
            {check.citation.label}
            <OutwardIcon className="size-4" />
            <span className="sr-only">(opens in a new tab)</span>
          </a>
        ) : (
          check.citation.label
        )}
      </dd>
      <dt className="text-soft max-sm:-mb-2.5">Policy</dt>
      <dd>
        {check.layer ? `${LAYERS[check.layer]} policy, version ${check.policyVersion}` : "Built into DialGuard"}
        <span className="text-soft"> · {check.ruleKey}</span>
      </dd>
    </dl>
  );
}
