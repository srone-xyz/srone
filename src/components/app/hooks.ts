"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useLocalStore } from "@/components/wallet/useLocalStore";
import { storageKey } from "@/config/storage";
import { emptySnapshot, snapshot, subscribe, type Stage } from "@/lib/engine";
import { explain } from "@/lib/client";
import type { Box } from "@/lib/vault";
import type { Market, TokenView } from "@/lib/server/market";
import type { RelayStatus } from "@/lib/server/relayer";

const never = () => () => undefined;
/** False on the server and in the first render of the browser. */
export const useReady = () => useSyncExternalStore(never, () => true, () => false);
export const useEngine = () => useSyncExternalStore(subscribe, snapshot, emptySnapshot);
/** The encrypted key file of this browser. Only written after it was proven to open. */
export const useBox = () => useLocalStore<Box | null>(storageKey("key"), null);

export function download(name: string, value: unknown) {
  const url = URL.createObjectURL(new Blob([JSON.stringify(value, null, 1)], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export type Polled<T> = { data: T | null; error: string; reload: () => void };
/** Reads a JSON address now and every `every` ms while the tab is visible. Old data of another address is dropped at once. */
export function usePoll<T>(url: string | null, every: number): Polled<T> {
  const [state, setState] = useState<{ url: string | null; data: T | null; error: string }>({ url: null, data: null, error: "" });
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!url) return;
    let off = false;
    let soon: ReturnType<typeof setTimeout> | undefined;
    const go = async () => {
      if (document.hidden) return;
      try {
        const res = await fetch(url);
        const j = (await res.json()) as T & { error?: string; busy?: boolean };
        if (off) return;
        if (!res.ok) {
          // Busy passes by itself, so this page asks again soon instead of leaving the visitor with it.
          if (j.busy) {
            clearTimeout(soon);
            soon = setTimeout(go, 4_000 + Math.random() * 2_000);
          }
          throw new Error(j.busy ? "The chain's RPC is busy. Trying again by itself…" : (j.error ?? "No answer."));
        }
        setState({ url, data: j, error: "" });
      } catch (e) {
        if (!off) setState((s) => ({ url, data: s.url === url ? s.data : null, error: (e as Error).message || "No answer." }));
      }
    };
    void go();
    const timer = setInterval(go, every);
    const back = () => !document.hidden && void go();
    document.addEventListener("visibilitychange", back);
    return () => {
      off = true;
      clearInterval(timer);
      clearTimeout(soon);
      document.removeEventListener("visibilitychange", back);
    };
  }, [url, every, n]);
  return { data: state.url === url ? state.data : null, error: state.url === url ? state.error : "", reload: useCallback(() => setN((x) => x + 1), []) };
}
export const useMarket = () => usePoll<Market>("/api/market", 15_000);
export const useToken = (address: string | null, range: string) => usePoll<TokenView>(address ? `/api/token?address=${address}&range=${range}` : null, 12_000);
export const useRelay = () => usePoll<RelayStatus>("/api/relay", 15_000);

/** One long action at a time, with its stage and its problem in words. */
export function useJob<R>() {
  const [stage, setStage] = useState<Stage | null>(null);
  const [error, setError] = useState("");
  const [result, setResult] = useState<R | null>(null);
  const busy = useRef(false);
  const run = useCallback(async (work: (onStage: (s: Stage) => void) => Promise<R>): Promise<R | null> => {
    if (busy.current) return null;
    busy.current = true;
    setError("");
    setResult(null);
    setStage("making");
    try {
      const r = await work(setStage);
      setResult(r);
      return r;
    } catch (e) {
      setError(explain(e));
      return null;
    } finally {
      busy.current = false;
      setStage(null);
    }
  }, []);
  return { stage, error, result, busy: stage !== null, run, clear: () => { setError(""); setResult(null); } };
}
/** The clock, for countdowns. 0 before the page runs. */
export function useNow(every = 1000) {
  const [now, setNow] = useState(0);
  useEffect(() => {
    const tick = () => setNow(Date.now());
    const first = setTimeout(tick, 0);
    const t = setInterval(tick, every);
    return () => {
      clearTimeout(first);
      clearInterval(t);
    };
  }, [every]);
  return now;
}
