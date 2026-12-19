import type { ReactNode } from "react";

import { Shell } from "@/components/shell";
import { SessionProvider } from "@/ui/session";

/** Every page in this group needs a session. `src/proxy.ts` checks it. */
export default function DemoLayout({ children }: { children: ReactNode }) {
  return (
    <SessionProvider>
      <Shell>{children}</Shell>
    </SessionProvider>
  );
}
