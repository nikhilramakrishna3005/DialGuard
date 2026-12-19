import { createHash, createHmac, timingSafeEqual } from "node:crypto";

import { seedId } from "@/db/seed";
import type { DemoAccess } from "@/env";

// A session is a signed cookie that names one workspace. The signature needs no
// database, so a request without a valid one is refused before any query runs.

// The __Host- prefix makes the browser require Secure and Path=/, and stops
// another subdomain from setting this cookie.
export const SESSION_COOKIE = "__Host-dialguard_session";
export const SESSION_DAYS = 7;

export type Session = { workspaceId: string };

/** The access code is part of the key, so changing it ends every session. */
const sign = ({ accessCode, secret }: DemoAccess, purpose: string, text: string) =>
  createHmac("sha256", secret)
    .update(JSON.stringify([purpose, accessCode, text]))
    .digest("base64url");

/** Compares hashes, so neither the length nor the content affects the time. */
function sameText(a: string, b: string) {
  const hash = (text: string) => createHash("sha256").update(text).digest();
  return timingSafeEqual(hash(a), hash(b));
}

export const isAccessCode = (access: DemoAccess, code: string) =>
  sameText(access.accessCode, code);

/** The same request key always names the same workspace. It can't be chosen. */
export const workspaceIdFor = (access: DemoAccess, requestKey: string) =>
  seedId("workspace", sign(access, "workspace", requestKey));

export function createToken(access: DemoAccess, workspaceId: string, expiresAt: Date) {
  const claims = `${workspaceId}.${Math.floor(expiresAt.getTime() / 1000)}`;
  return `${claims}.${sign(access, "session", claims)}`;
}

/** SameSite=Lax keeps links to the demo working. Writes also check the origin. */
export function sessionCookie(token: string, expiresAt: Date) {
  return `${SESSION_COOKIE}=${token}; Path=/; Expires=${expiresAt.toUTCString()}; HttpOnly; Secure; SameSite=Lax`;
}

export function readSession(
  request: Request,
  access: DemoAccess,
  now = Date.now(),
): Session | null {
  const token = request.headers
    .get("cookie")
    ?.split(/;\s*/)
    .find((pair) => pair.startsWith(`${SESSION_COOKIE}=`))
    ?.slice(SESSION_COOKIE.length + 1);
  const parts = token?.match(/^([0-9a-f-]{36})\.(\d{10})\.([\w-]{43})$/);
  if (!parts) return null;
  const [, workspaceId, expires, signature] = parts;
  if (!sameText(signature, sign(access, "session", `${workspaceId}.${expires}`))) return null;
  return Number(expires) * 1000 > now ? { workspaceId } : null;
}
