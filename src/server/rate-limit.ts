/**
 * Limits attempts per client, in this server process only. It avoids the
 * database on purpose: guessing must not cost queries. Several server instances
 * each count on their own, so the long access code stays the main defense.
 */
export function createLimiter(max: number, windowMs: number, maxClients = 5_000) {
  const clients = new Map<string, { count: number; resetsAt: number }>();
  return (client: string, now = Date.now()): boolean => {
    const current = clients.get(client);
    if (current && current.resetsAt > now) {
      current.count += 1;
      return current.count <= max;
    }
    clients.delete(client);
    // A Map keeps insertion order, so the first entry is the oldest.
    if (clients.size >= maxClients) clients.delete(clients.keys().next().value!);
    clients.set(client, { count: 1, resetsAt: now + windowMs });
    return true;
  };
}

/** Vercel sets this header itself. Elsewhere a client may be able to fake it. */
export const clientAddress = (request: Request) =>
  request.headers.get("x-forwarded-for")?.split(",")[0].trim() || "unknown";
