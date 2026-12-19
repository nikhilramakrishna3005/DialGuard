import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "DialGuard",
  description:
    "Synthetic-data prototype of an explainable, tenant-aware pre-dial policy engine",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full font-sans">{children}</body>
    </html>
  );
}
