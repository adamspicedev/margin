import { useCallback, useEffect, useRef, useState } from "react";
import type { ApiError, Dashboard } from "../shared/types.ts";

type State =
  | { kind: "loading" }
  | { kind: "ready"; dashboard: Dashboard; refreshing: boolean; error: ApiError | null }
  | { kind: "failed"; error: ApiError };

const isApiErrorBody = (body: unknown): body is { error: ApiError } =>
  typeof body === "object" && body !== null && "error" in body && typeof body.error === "object";

const isDashboard = (body: unknown): body is Dashboard =>
  typeof body === "object" &&
  body !== null &&
  "items" in body &&
  Array.isArray(body.items) &&
  "viewer" in body;

const request = async (force: boolean): Promise<Dashboard> => {
  if (window.prMonitor) {
    const result = await window.prMonitor.fetchDashboard(force);
    if (result.ok) return result.data;
    throw result.error;
  }
  const res = await fetch(`/api/dashboard${force ? "?force=1" : ""}`);
  const body: unknown = await res.json().catch(() => null);
  if (isApiErrorBody(body)) throw body.error;
  if (!res.ok || !isDashboard(body))
    throw {
      kind: "unknown",
      message: `The local server answered ${res.status}. Is it running?`,
    } satisfies ApiError;
  return body;
};

const toApiError = (error: unknown): ApiError =>
  typeof error === "object" &&
  error !== null &&
  "kind" in error &&
  "message" in error &&
  typeof error.message === "string"
    ? {
        kind: error.kind === "auth" || error.kind === "github" ? error.kind : "unknown",
        message: error.message,
      }
    : { kind: "unknown", message: "Could not reach the local server. Is `pnpm dev` running?" };

// Refetching on focus catches up after the laptop sleeps or the tab sat hidden.
const staleAfterMs = 30_000;

export const useDashboard = (intervalMs: number) => {
  const [state, setState] = useState<State>({ kind: "loading" });
  const lastLoad = useRef(0);

  const load = useCallback(async (force: boolean) => {
    lastLoad.current = Date.now();
    setState((s) => (s.kind === "ready" ? { ...s, refreshing: true } : s));
    try {
      const dashboard = await request(force);
      setState({ kind: "ready", dashboard, refreshing: false, error: null });
    } catch (error) {
      const apiError = toApiError(error);
      setState((s) =>
        s.kind === "ready"
          ? { ...s, refreshing: false, error: apiError }
          : { kind: "failed", error: apiError },
      );
    }
  }, []);

  useEffect(() => {
    void load(false);
    const timer = setInterval(() => void load(false), intervalMs);
    const onFocus = () => {
      if (document.visibilityState === "visible" && Date.now() - lastLoad.current > staleAfterMs)
        void load(false);
    };
    document.addEventListener("visibilitychange", onFocus);
    window.addEventListener("focus", onFocus);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onFocus);
      window.removeEventListener("focus", onFocus);
    };
  }, [intervalMs, load]);

  return { state, refresh: () => load(true) };
};
