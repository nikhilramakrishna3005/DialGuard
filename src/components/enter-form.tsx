"use client";

import { type FormEvent, useRef, useState } from "react";

import { api, ApiError } from "@/ui/api";
import { Button } from "./primitives";

/** Only our own screens, so a link can't send a visitor somewhere else. */
const SCREENS = ["/scenarios", "/history"];

export function EnterForm() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const input = useRef<HTMLInputElement>(null);
  // Repeating a request with this key returns the same workspace.
  const key = useRef<string | null>(null);

  async function enter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const accessCode = input.current!.value.trim();
    if (!accessCode || pending) return;
    key.current ??= crypto.randomUUID();
    setPending(true);
    setError(null);
    try {
      await api.enter(accessCode, key.current);
      const next = new URLSearchParams(window.location.search).get("next") ?? "";
      // A full load, so nothing from before the session is reused.
      window.location.assign(SCREENS.includes(next) ? next : "/");
    } catch (reason) {
      const failure = reason instanceof ApiError ? reason : new ApiError("unknown", "Something went wrong.", true);
      // That workspace has expired, so the next try asks for a new one.
      if (failure.code === "session_required") key.current = null;
      setError(failure);
      setPending(false);
      input.current?.focus();
    }
  }

  return (
    <form onSubmit={enter} className="mt-9">
      <label htmlFor="code" className="font-semibold">Access code</label>
      <div className="mt-2 flex flex-col gap-3 sm:flex-row">
        <input
          ref={input}
          id="code"
          type="password"
          autoComplete="current-password"
          required
          maxLength={200}
          aria-invalid={error ? true : undefined}
          aria-describedby={error ? "code-error" : undefined}
          className="h-14 min-w-0 shrink-0 rounded-2xl sm:flex-1 border-2 border-line bg-white px-4 text-lg"
        />
        <Button type="submit" disabled={pending} className="min-h-14">
          {pending ? "Setting up…" : "Enter"}
        </Button>
      </div>
      <p id="code-error" role="alert" className="mt-3 min-h-7 text-stop">
        {error && `${error.message}${/[.!?]$/.test(error.message) ? "" : "."}`}
      </p>
    </form>
  );
}
