import type { Metadata } from "next";

import { EnterForm } from "@/components/enter-form";
import { Mark } from "@/components/icons";

export const metadata: Metadata = { title: "Enter" };

export default function EnterPage() {
  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col justify-center px-5 py-14 sm:px-8">
      <p className="flex items-center gap-2.5 text-pass">
        <Mark />
        <span className="font-display text-[22px] font-semibold tracking-tight text-ink">DialGuard</span>
      </p>
      <h1 className="mt-10 font-display text-[44px] font-medium leading-[1.02] tracking-[-0.035em] sm:text-[60px]">
        Know before <span className="whitespace-nowrap text-leaf">you dial.</span>
      </h1>
      <p className="mt-4 text-lg text-soft">
        This is a private demo with made-up people and simulated calls. You get your own copy to try.
      </p>
      <EnterForm />
    </main>
  );
}
