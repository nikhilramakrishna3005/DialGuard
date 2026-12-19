import { type NextRequest, NextResponse } from "next/server";

import { readDemoAccess } from "@/env";
import { readSession } from "@/server/session";

/**
 * Sends visitors without a session to the access-code page. Pages are closed
 * unless listed here. The API checks every request itself and never relies on
 * this, so it is left alone.
 */
export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (pathname.startsWith("/api/")) return NextResponse.next();
  const access = readDemoAccess();
  if (pathname !== "/enter" && !(access && readSession(request, access))) {
    const enter = new URL("/enter", request.url);
    if (pathname !== "/") enter.searchParams.set("next", pathname);
    const response = NextResponse.redirect(enter);
    response.headers.set("Cache-Control", "no-store");
    return response;
  }
  return NextResponse.next();
}

// Next.js serves only build assets under _next/. They hold no visitor data, and
// the access-code page needs them.
export const config = { matcher: "/((?!_next/|favicon\\.ico$).*)" };
