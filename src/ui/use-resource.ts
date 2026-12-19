"use client";

import { useEffect, useEffectEvent, useState, useSyncExternalStore } from "react";

import { ApiError } from "./api";

/**
 * Loads data for a key. A new key hides the old data at once, so a result is
 * never shown next to inputs it doesn't belong to.
 */
export function useResource<T>(
  key: string | null,
  load: (signal: AbortSignal) => Promise<T>,
  refreshMs?: number,
) {
  const [state, setState] = useState<{ key: string; data?: T; error?: ApiError } | null>(null);
  const [version, setVersion] = useState(0);
  const run = useEffectEvent((signal: AbortSignal) => load(signal));

  useEffect(() => {
    if (key === null) return;
    const controller = new AbortController();
    const refresh = () =>
      run(controller.signal).then(
        (data) => {
          if (!controller.signal.aborted) setState({ key, data });
        },
        (error: unknown) => {
          if (controller.signal.aborted) return;
          setState({
            key,
            error:
              error instanceof ApiError
                ? error
                : new ApiError("unknown", "Something went wrong.", true),
          });
        },
      );
    void refresh();
    const timer = refreshMs ? setInterval(refresh, refreshMs) : undefined;
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [key, version, refreshMs]);

  const current = state?.key === key ? state : null;
  return {
    data: current?.data,
    error: current?.error,
    /** Shows the loading state and loads again. */
    retry: () => {
      setState(null);
      setVersion((v) => v + 1);
    },
    /** Loads again but keeps showing the current data until then. */
    refresh: () => setVersion((v) => v + 1),
  };
}

const TICK = 15_000;
const subscribe = (notify: () => void) => {
  const timer = setInterval(notify, 1_000);
  return () => clearInterval(timer);
};
const tick = () => Math.floor(Date.now() / TICK) * TICK;

/** The current time, updated every 15 seconds. Zero on the server. */
export const useNow = () => useSyncExternalStore(subscribe, tick, () => 0);
