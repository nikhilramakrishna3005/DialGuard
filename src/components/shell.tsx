"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

import { useSessionState } from "@/ui/session";
import { Mark } from "./icons";
import { Button, ErrorNote } from "./primitives";

const LINKS = [
  { href: "/", label: "Dial" },
  { href: "/scenarios", label: "Scenarios" },
  { href: "/history", label: "History" },
];

export function Shell({ children }: { children: ReactNode }) {
  const path = usePathname();
  return (
    <>
      <a href="#main" className="sr-only focus:not-sr-only focus:absolute focus:z-20 focus:m-3 focus:rounded-xl focus:bg-white focus:p-3">
        Skip to content
      </a>
      <header className="mx-auto flex w-full max-w-[1320px] flex-wrap items-center gap-x-10 gap-y-3 px-5 py-5 sm:px-8 lg:px-12">
        <Link href="/" className="flex items-center gap-2.5 rounded-lg text-pass">
          <Mark />
          <span className="font-display text-[22px] font-semibold tracking-tight text-ink">DialGuard</span>
        </Link>
        <nav aria-label="Main" className="order-last flex w-full gap-1 rounded-2xl bg-sage p-1 sm:order-none sm:w-auto">
          {LINKS.map(({ href, label }) => {
            const active = path === href;
            return (
              <Link
                key={href}
                href={href}
                aria-current={active ? "page" : undefined}
                className={`flex-1 rounded-xl px-5 py-2 text-center text-[15px] font-medium transition-colors sm:flex-none ${active ? "bg-white text-ink shadow-sm" : "text-soft hover:text-ink"}`}
              >
                {label}
              </Link>
            );
          })}
        </nav>
        <p className="ml-auto text-right text-sm leading-tight text-soft">
          <strong className="font-semibold text-ink">Simulation</strong>
          <span className="max-sm:hidden"> · no real calls</span>
        </p>
      </header>
      <main id="main" className="mx-auto w-full max-w-[1320px] flex-1 px-5 pb-16 pt-4 sm:px-8 lg:px-12 lg:pt-8">
        <Ready>{children}</Ready>
      </main>
      <footer className="mx-auto w-full max-w-[1320px] px-5 pb-8 text-sm leading-relaxed text-soft sm:px-8 lg:px-12">
        <p className="max-w-3xl border-t border-line pt-6">
          DialGuard is a prototype with made-up people and simulated calls. Its rules are examples for
          Oklahoma and Florida, with only federal and agency rules for Texas. A passing result is not
          legal clearance to call anyone.
        </p>
      </footer>
    </>
  );
}

/** Shows the page once the demo's reps and prospects have loaded. */
function Ready({ children }: { children: ReactNode }) {
  const state = useSessionState();
  if (state.status === "ready") {
    return state.session.contacts.length > 0 ? children : (
      <Notice title="No prospects yet" text="Run npm run db:seed to add the demo data, then reload this page." />
    );
  }
  if (state.status === "loading") {
    return (
      <div role="status" className="animate-breathe">
        <span className="sr-only">Loading DialGuard</span>
        <div className="h-12 w-2/3 max-w-md rounded-2xl bg-sage" />
        <div className="mt-8 h-96 rounded-[32px] bg-sage" />
      </div>
    );
  }
  if (state.error.code === "demo_mode_required") {
    return <Notice title="Demo mode is off" text="DialGuard works only as a demo. Set DEMO_MODE=true on the server to turn it on." />;
  }
  return (
    <Notice title="DialGuard didn’t load">
      <ErrorNote error={state.error} />
      <Button onClick={state.retry} className="mt-6">Try again</Button>
    </Notice>
  );
}

function Notice({ title, text, children }: { title: string; text?: string; children?: ReactNode }) {
  return (
    <div className="max-w-xl py-16">
      <h1 className="font-display text-4xl font-medium tracking-tight sm:text-5xl">{title}</h1>
      {text && <p className="mt-4 text-lg text-soft">{text}</p>}
      {children && <div className="mt-4">{children}</div>}
    </div>
  );
}
