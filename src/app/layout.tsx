import type { Metadata } from "next";
import { Bricolage_Grotesque, Figtree } from "next/font/google";

import { Shell } from "@/components/shell";
import { SessionProvider } from "@/ui/session";
import "./globals.css";

const figtree = Figtree({ subsets: ["latin"], variable: "--font-figtree" });
const bricolage = Bricolage_Grotesque({
  subsets: ["latin"],
  variable: "--font-bricolage",
});

export const metadata: Metadata = {
  title: { default: "DialGuard", template: "%s · DialGuard" },
  description:
    "Know before you dial. A simulation that checks calls against example calling rules, using synthetic data.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${figtree.variable} ${bricolage.variable} h-full antialiased`}>
      <body className="flex min-h-full flex-col font-sans">
        <SessionProvider>
          <Shell>{children}</Shell>
        </SessionProvider>
      </body>
    </html>
  );
}
