import { Spent, type Purse } from "@/lib/feeds/purse";
import "server-only";
import { readCappedResponse } from "@/lib/server/capped";
import { endpoints, isLocal, logEndpoints } from "@/lib/feeds/endpoints";
import { BUSY, GENERIC_REFUSAL, TooWide, pastHead, saysTooWide, upstreamError } from "@/lib/feeds/rpc-errors";

/*
 * JSON-RPC reads from the server against Robinhood Chain. The configured endpoint is tried first,
 * then the public fallbacks. Reads only: nothing here signs or sends a transaction.
 *
 * Error rule (the browser sees these through /api/rpc): only a real revert (code 3 or a "revert" message) is passed on, with its
 * revert data (fixed message, validated hex). Any other upstream error is reported with a fixed message, never the node's own
 * words, which can carry the provider URL or key. See rpc-errors.ts.
 *
 * Nodes are not equally far: the public fallbacks run some blocks ahead of the official one, and only that one (or the operator's own)
 * serves event logs. So a newest block and the logs up to it are always read from one node: see onLogNode and the option `node`.
 */

export class RpcError extends Error {
  constructor(message: string, readonly revert = false, readonly data: string | null = null, readonly status = 0, readonly final = false) {
    super(message);
  }
}

const timeoutFor = (url: string, live: number) => (isLocal(url) ? 45_000 : live);
const BUSY_RETRIES = [500, 1500, 3500];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const MAX_RESPONSE_BYTES = 2_000_000;
export const TOO_LARGE = "Upstream response too large.";
/** After the first node failed, reads start at the one that answered, for this long. Then the first is asked again. */
const AWAY_MS = 30_000;
let away = { index: 0, until: 0 };
const firstChoice = (list: string[]) => (Date.now() < away.until && away.index < list.length ? away.index : 0);
function answeredBy(i: number) {
  if (i === 0) away = { index: 0, until: 0 };
  else if (Date.now() >= away.until || away.index !== i) away = { index: i, until: Date.now() + AWAY_MS };
}

/** Log searches on their way at once. The official node refuses larger bursts and then makes everybody wait. */
const LOG_SEARCHES = 3;
let searching = 0;
const queue: (() => void)[] = [];
async function searchSlot<T>(work: () => Promise<T>): Promise<T> {
  if (searching >= LOG_SEARCHES) await new Promise<void>((go) => queue.push(go));
  else searching++;
  try {
    return await work();
  } finally {
    const next = queue.shift();
    if (next) next();
    else searching--;
  }
}

/** Most upstream requests one rpc() or rpcBatch() may cause, over all endpoints together. */
export const MAX_ATTEMPTS = 5;

/**
 * A JSON-RPC answer whose error is a rate limit (code 429 or "too many requests"). A revert never is: its text comes from the called
 * contract, which could otherwise make this server repeat the call.
 */
export function isBusyBody(body: unknown): boolean {
  const e = (body as { error?: { code?: number; message?: string; data?: unknown } } | null)?.error;
  if (!e) return false;
  const text = typeof e.message === "string" ? e.message : "";
  if (e.code === 3 || /^\s*execution reverted/i.test(text) || (typeof e.data === "string" && e.data.startsWith("0x"))) return false;
  return e.code === 429 || /too many requests|rate limit/i.test(text);
}

async function post(url: string, body: unknown, maxBytes = MAX_RESPONSE_BYTES, purse?: Purse) {
  const left = purse ? purse.take() : Infinity;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), Math.min(timeoutFor(url, 9_000), left));
  try {
    const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), cache: "no-store", signal: ctrl.signal });
    if (!res.ok || !res.body) {
      if (res.body) await res.body.cancel().catch(() => undefined);
      throw new RpcError(`RPC HTTP ${res.status}`, false, null, res.status);
    }
    const text = await readCappedResponse(res, maxBytes);
    if (text === null) {
      ctrl.abort();
      throw new RpcError(TOO_LARGE, false, null, 0, true);
    }
    const parsed = JSON.parse(text);
    if (isBusyBody(parsed)) throw new RpcError("RPC 429", false, null, 429);
    if (pastHead((parsed as { error?: { message?: string } } | null)?.error?.message)) throw new RpcError("RPC behind", false, null, BEHIND);
    return parsed;
  } catch (e) {
    // Cut short by the deadline: that says nothing about the node.
    if (purse?.over() && !(e instanceof RpcError)) purse.stop();
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/** Our own status for "this node does not know that block yet". */
const BEHIND = 425;
const passes = (e: unknown) => e instanceof RpcError && (e.status === 429 || e.status === BEHIND);
/** Repeats a busy answer, or one of a node that is a moment behind, but keeps one attempt for each endpoint in `after` that has not been asked yet. */
async function postPatient(url: string, body: unknown, budget: { left: number }, after: number, maxBytes?: number, purse?: Purse) {
  for (let k = 0; ; k++) {
    budget.left--;
    try {
      return await post(url, body, maxBytes, purse);
    } catch (e) {
      if (!passes(e) || k >= BUSY_RETRIES.length || budget.left <= after) throw e;
      await sleep(BUSY_RETRIES[k] + Math.floor(Math.random() * 200));
    }
  }
}

export type Ask = { maxBytes?: number; /** Only this node may answer. */ node?: string; /** Pays for every attempt. */ purse?: Purse };

/** Runs a reading that needs a newest block and the logs up to it. Every request inside goes to the one `node` it is given. If it fails there, the whole reading starts again at the next node. */
export async function onLogNode<T>(job: (node: string) => Promise<T>): Promise<T> {
  let last: unknown;
  for (const node of logEndpoints()) {
    try {
      return await job(node);
    } catch (e) {
      if (e instanceof TooWide || e instanceof Spent || (e instanceof RpcError && e.revert)) throw e;
      if (!(last instanceof RpcError && last.status === 429)) last = e;
    }
  }
  throw last;
}

export async function rpc<T>(method: string, params: unknown[], { maxBytes, node, purse }: Ask = {}): Promise<T> {
  const forLogs = method === "eth_getLogs";
  const list = node ? [node] : forLogs ? logEndpoints() : endpoints();
  const free = !node && !forLogs;
  const first = free ? firstChoice(list) : 0;
  const budget = { left: MAX_ATTEMPTS };
  let last: unknown;
  let wide = false;
  let busy = false;
  for (let n = 0; n < list.length && budget.left > 0; n++) {
    const i = (first + n) % list.length;
    try {
      const ask = () => postPatient(list[i], { jsonrpc: "2.0", id: 1, method, params }, budget, list.length - n - 1, maxBytes, purse);
      const body = (await (forLogs ? searchSlot(ask) : ask())) as { result?: T; error?: { message?: string; code?: number; data?: unknown } };
      if (body.error && forLogs && saysTooWide(body.error.message)) {
        wide = true;
        continue;
      }
      if (body.error) throw upstreamError(body.error, RpcError, method);
      if (free) answeredBy(i);
      return body.result as T;
    } catch (error) {
      if (error instanceof Spent) throw error;
      if (error instanceof RpcError && error.message === TOO_LARGE && forLogs) throw new TooWide();
      if (error instanceof RpcError && (error.revert || error.final)) throw error;
      if (error instanceof RpcError && error.status === 429) busy = true;
      last = error;
    }
  }
  // A busy endpoint may still take the whole range later. Cutting it up would only add requests.
  if (busy) throw new RpcError(BUSY, false, null, 429);
  if (wide) throw new TooWide();
  throw last instanceof RpcError && last.message === GENERIC_REFUSAL ? last : new RpcError(GENERIC_REFUSAL);
}

export async function rpcBatch<T>(calls: { method: string; params: unknown[] }[], { maxBytes, node, purse }: Ask = {}): Promise<(T | null)[]> {
  if (calls.length === 0) return [];
  const list = node ? [node] : endpoints();
  const first = node ? 0 : firstChoice(list);
  const budget = { left: MAX_ATTEMPTS };
  let busy = false;
  for (let n = 0; n < list.length && budget.left > 0; n++) {
    const i = (first + n) % list.length;
    try {
      const body = (await postPatient(list[i], calls.map((c, id) => ({ jsonrpc: "2.0", id, ...c })), budget, list.length - n - 1, maxBytes, purse)) as { id: number; result?: T; error?: unknown }[];
      if (!Array.isArray(body)) throw new RpcError("batch unsupported");
      // A node may refuse single entries of a batch because it is busy. That is no answer about them.
      if (body.some((entry) => isBusyBody(entry))) throw new RpcError("RPC 429", false, null, 429);
      if (!node) answeredBy(i);
      const out: (T | null)[] = calls.map(() => null);
      for (const entry of body) if (typeof entry.id === "number" && !entry.error && entry.result !== undefined) out[entry.id] = entry.result;
      return out;
    } catch (error) {
      if (error instanceof Spent) throw error;
      if (error instanceof RpcError && error.status === 429) busy = true;
    }
  }
  throw busy ? new RpcError(BUSY, false, null, 429) : new RpcError(GENERIC_REFUSAL);
}
