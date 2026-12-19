"use client";

import type { ComponentProps, ReactNode } from "react";

import type { ApiError } from "@/ui/api";
import { ChevronIcon } from "./icons";

const BUTTONS = {
  primary: "bg-ink text-white hover:bg-pass",
  quiet: "bg-sage text-ink hover:bg-line",
  danger: "bg-stop text-white hover:bg-[#942c21]",
  /** For use on a colored decision panel. */
  onColor: "bg-white text-ink hover:bg-white/85",
};

export function Button({
  look = "primary",
  className = "",
  ...props
}: ComponentProps<"button"> & { look?: keyof typeof BUTTONS }) {
  return (
    <button
      type="button"
      {...props}
      className={`min-h-13 rounded-2xl px-6 py-3 text-[17px] font-semibold transition-[background-color,transform] active:scale-[0.98] disabled:opacity-60 ${BUTTONS[look]} ${className}`}
    />
  );
}

/** A native select that reads as part of a sentence. */
export function InlineSelect({
  label,
  className = "",
  children,
  ...props
}: ComponentProps<"select"> & { label: string }) {
  return (
    <span className="relative inline-flex max-w-full items-center">
      <select
        aria-label={label}
        {...props}
        className={`max-w-full appearance-none truncate rounded-xl bg-sage py-1.5 pl-3.5 pr-9 font-semibold text-ink transition-colors [field-sizing:content] hover:bg-line ${className}`}
      >
        {children}
      </select>
      <ChevronIcon className="pointer-events-none absolute right-2.5 size-5 text-leaf" />
    </span>
  );
}

// Tints for initials. They carry no meaning; they only help tell people apart.
const TINTS = ["bg-[#cfe6d5]", "bg-[#f9d9c4]", "bg-[#cfe0f3]", "bg-[#f6e3a8]", "bg-[#e2d7f0]", "bg-[#f5cfd3]"];

export function Avatar({ name, className = "size-11 text-[15px]" }: { name: string; className?: string }) {
  const initials = name.split(" ").map((part) => part[0]).slice(0, 2).join("");
  const tint = TINTS[[...name].reduce((sum, char) => sum + char.charCodeAt(0), 0) % TINTS.length];
  return (
    <span aria-hidden="true" className={`grid shrink-0 place-items-center rounded-full font-semibold text-ink ${tint} ${className}`}>
      {initials}
    </span>
  );
}

export function ErrorNote({ error, children }: { error: ApiError; children?: ReactNode }) {
  return (
    <p role="alert" className="text-lg">
      {error.message} {children}
    </p>
  );
}
