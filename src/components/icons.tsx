import type { ReactNode } from "react";

import type { Outcome } from "@/engine";

type Props = { className?: string };

const Icon = ({ className = "size-5", children }: Props & { children: ReactNode }) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={2}
    strokeLinecap="round"
    strokeLinejoin="round"
    className={`shrink-0 ${className}`}
    aria-hidden="true"
  >
    {children}
  </svg>
);

export const CheckIcon = (p: Props) => <Icon {...p}><path d="m5 12.5 4.5 4.5L19 7.5" /></Icon>;
export const CrossIcon = (p: Props) => <Icon {...p}><path d="m6.5 6.5 11 11m0-11-11 11" /></Icon>;
export const QuestionIcon = (p: Props) => (
  <Icon {...p}><path d="M8.7 8.8a3.4 3.4 0 0 1 6.6 1.1c0 2.3-3.3 2.6-3.3 4.6" /><path d="M12 18.4v.1" /></Icon>
);
export const MinusIcon = (p: Props) => <Icon {...p}><path d="M7 12h10" /></Icon>;
export const ChevronIcon = (p: Props) => <Icon {...p}><path d="m7 10 5 5 5-5" /></Icon>;
export const ArrowIcon = (p: Props) => <Icon {...p}><path d="M5 12h14m-5.5-5.5L19 12l-5.5 5.5" /></Icon>;
export const SearchIcon = (p: Props) => <Icon {...p}><circle cx="11" cy="11" r="6" /><path d="m15.5 15.5 4 4" /></Icon>;
export const OutwardIcon = (p: Props) => <Icon {...p}><path d="M8 16 16 8m-6.5 0H16v6.5" /></Icon>;

/** Each outcome has its own shape, so color is never the only signal. */
export function OutcomeIcon({ outcome, className }: Props & { outcome: Outcome }) {
  if (outcome === "allowed") return <CheckIcon className={className} />;
  return outcome === "blocked" ? <CrossIcon className={className} /> : <QuestionIcon className={className} />;
}

/** DialGuard's mark: a dial with a guarded gap. */
export const Mark = ({ className = "size-8" }: Props) => (
  <svg viewBox="0 0 32 32" className={className} aria-hidden="true">
    <path
      d="M21.6 5.6A12 12 0 1 0 27 11"
      fill="none"
      stroke="currentColor"
      strokeWidth="4"
      strokeLinecap="round"
    />
    <circle cx="16" cy="16" r="4.2" className="fill-hold" />
  </svg>
);
