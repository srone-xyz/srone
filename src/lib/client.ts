import { decodeErrorResult, decodeFunctionResult, encodeFunctionData, parseAbi, type Abi } from "viem";
import { CHAIN } from "@/config/brand";
import { VAULT_ADDRESS } from "@/config/contracts";
import { TooWide, pastHead, saysTooWide } from "@/lib/feeds/rpc-errors";
import { isNeutral } from "@/lib/neutral";
import { Gap } from "@/lib/vaultlog";
import { VAULT_ABI, type RawLog } from "@/lib/sronevault";
import { readCappedResponse } from "@/lib/server/capped";
import { buildTxFees, gasShortfall, type TxFees } from "@/lib/txfees";

/** The generated verifiers refuse a bad proof with errors of their own. To a visitor they all mean the same. */
const PROOF_ERRORS = ["ConsistencyCheckFailed", "GeminiChallengeInSubgroup", "InvertOfZero", "ModExpFailed", "PointAtInfinity", "ProofLengthWrong", "PublicInputsLengthWrong", "ShpleminiFailed", "SumcheckFailed", "ValueGeFieldOrder", "ValueGeGroupOrder", "ValueGeLimbMax"];
export const ALL_ERRORS: Abi = [...VAULT_ABI.filter((x) => x.type === "error"), ...parseAbi([...PROOF_ERRORS.map((n) => `error ${n}()`), "error ProofLengthWrongWithLogN(uint256 logN, uint256 actualLength, uint256 expectedLength)"])];
const BAD_PROOF = "The contract refused the proof. Nothing moved.";

/** Plain words for each refusal of SroneVault. */
export const ERROR_WORDS: Record<string, string> = {
  AlreadySpent: "This note was already spent. Nothing moved a second time.",
  BadAmount: "The vault does not take this amount.",
  BadFee: "The fee is above what the vault allows, or its receiver is wrong.",
  BadProof: BAD_PROOF,
  BadReceiver: "The vault cannot pay this address.",
  BadSize: "Only the three fixed sizes work: 0.005, 0.02 and 0.05 ETH.",
  BuyLimit: "The vault has used up its buys for now. Room grows back within the hour; sales by others give room back too.",
  ExitLimit: "The vault has paid out as much ETH as it may in this hour. Room grows back every minute, so try a smaller amount or come back later.",
  Expired: "The time limit of this transaction has passed. Nothing moved. Make it again.",
  NotAField: "A value in this transaction is out of range.",
  NotOpenYet: "Deposits are open to team wallets only for now.",
  NotTradable: "The vault does not trade this token. It takes tokens that Pons launched against ETH and that trade in their Uniswap pool.",
  PartlyFilled: "The pool cannot fill the whole amount. Nothing moved. Try a smaller one.",
  Paused: "The owner has paused this. Withdrawals always stay open.",
  PaymentFailed: "The receiver refused the ETH. Nothing moved. Use an ordinary wallet address.",
  TokenShort: "This token took a part of its balance away from the vault, so nobody can buy it here any more.",
  TooFewLeft: "Fewer than three of these withdrawals are still open.",
  TooLittleReceived: "The price moved past your limit. Nothing moved.",
  TreeFull: "The vault has used up all its places. Only full withdrawals work now.",
  UnknownRoot: "The vault does not know the state this proof was made for. Refresh and make it again.",
  VaultFull: "The vault takes at most 5 ETH, and this deposit does not fit. Nothing was taken.",
  WrongCount: "A shared exit needs three to seven withdrawals.",
  ReentrancyGuardReentrantCall: "The token tried to call the vault back. Nothing moved.",
  ProofLengthWrongWithLogN: BAD_PROOF,
  ...Object.fromEntries(PROOF_ERRORS.map((n) => [n, BAD_PROOF])),
};

/*
 * Browser-side reads. A read that names a wallet, a note or a transaction goes straight to a public RPC of the chain, never to
 * this site's server (see neutral.ts). Neutral reads try the site's relay first, because some networks intercept the RPC host.
 */

// A local test chain (anvil) gets no public fallback, so reads never mix two chains.
const LOCAL = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])(:\d+)?(\/|$)/.test(CHAIN.rpc);
// Under its two names it counts as two endpoints, so the end-to-end run can bend or stop one of them.
const DIRECT = LOCAL ? [...new Set([CHAIN.rpc, CHAIN.rpc.replace("127.0.0.1", "localhost")])] : [...new Set([CHAIN.rpc, ...CHAIN.fallbackRpcs])];
/** Who is asked for the event list. The other public RPCs refuse it or cut it into useless pieces; without these, this site's copy is used. */
const LOGS = LOCAL ? DIRECT : [...new Set([CHAIN.rpc, CHAIN.publicRpc])];
/** After the first direct endpoint failed, the one that answered comes first for this long. */
const AWAY_MS = 30_000;
let away = { index: 0, until: 0 };

function endpointsFor(calls: { method: string; params: unknown[] }[]): string[] {
  const first = Date.now() < away.until ? away.index : 0;
  const direct = DIRECT.map((_, n) => DIRECT[(first + n) % DIRECT.length]);
  return calls.every((c) => isNeutral(c, VAULT_ADDRESS)) ? ["/api/rpc", ...direct] : direct;
}
const worked = (url: string) => {
  const i = DIRECT.indexOf(url);
  if (i > 0 && (Date.now() >= away.until || away.index !== i)) away = { index: i, until: Date.now() + AWAY_MS };
  else if (i === 0) away = { index: 0, until: 0 };
};
const post = (url: string, body: unknown, wait = 20_000) => fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), cache: "no-store", referrerPolicy: "no-referrer", signal: AbortSignal.timeout(wait) });

export const DECLINED = "The request was declined in the wallet.";
/** Start of every message that means the wallet was not opened. */
export const NOT_SENT = "Not sent:";

export class ChainError extends Error {
  constructor(
    message: string,
    readonly data: string | null = null,
    readonly final = false,
  ) {
    super(message);
  }
}

type RpcBody = { id?: number; result?: unknown; error?: { message?: string; data?: unknown; code?: number } | string };

function errorData(e: { data?: unknown }) {
  if (typeof e.data === "string") return e.data;
  const inner = e.data as { data?: unknown } | null;
  return inner && typeof inner.data === "string" ? inner.data : null;
}

/** One JSON-RPC call with endpoint fallback. A revert is final (not retried elsewhere). `direct` skips this site's relay, to check what the site says. */
export const rpcCall = async <T>(method: string, params: unknown[], direct = false): Promise<T> => (await rpcAsk<T>(method, params, direct)).result;
/** The same, with the endpoint that answered. */
async function rpcAsk<T>(method: string, params: unknown[], direct: boolean): Promise<{ result: T; from: string }> {
  let last: unknown = null;
  for (const url of endpointsFor([{ method, params }]).filter((u) => !direct || u !== "/api/rpc")) {
    try {
      const res = await post(url, { jsonrpc: "2.0", id: 1, method, params });
      const body = (await res.json().catch(() => null)) as RpcBody | null;
      if (!body) throw new Error(`RPC ${res.status}`);
      if (typeof body.error === "string") throw new Error(body.error);
      if (body.error) {
        const final = body.error.code === 3;
        throw new ChainError(body.error.message ?? "RPC error", errorData(body.error), final);
      }
      worked(url);
      return { result: body.result as T, from: url };
    } catch (error) {
      if (error instanceof ChainError && error.final) throw error;
      last = error;
    }
  }
  throw last instanceof Error ? last : new Error("The chain could not be reached.");
}

/** Largest answer to one log request. A larger one is asked again in smaller parts. */
const MAX_LOG_BYTES = 12_000_000;
const BUSY_WAITS = [1_500, 3_000, 6_000];
type AskLogs = { result?: unknown; error?: { code?: number; message?: string } };
/** One question to one node, repeated while it is busy or a moment behind. Throws TooWide when a smaller range would help. */
async function askNode<T>(url: string, method: string, params: unknown[]): Promise<T> {
  for (let k = 0; ; k++) {
    const res = await post(url, { jsonrpc: "2.0", id: 1, method, params }, 60_000);
    const text = await readCappedResponse(res, MAX_LOG_BYTES);
    if (text === null) throw new TooWide();
    let body: AskLogs = {};
    try {
      body = JSON.parse(text) as AskLogs;
    } catch {
      // not JSON: handled by the status below
    }
    if (body.result !== undefined && body.result !== null) return body.result as T;
    const said = body.error?.message ?? "";
    if (saysTooWide(said)) throw new TooWide();
    const again = res.status === 429 || body.error?.code === 429 || /too many requests|rate limit/i.test(said) || pastHead(said);
    if (!again || k >= BUSY_WAITS.length) throw new Error(again ? "The public RPC is busy. This page keeps trying." : "The public RPC refused the list of transactions.");
    await new Promise((r) => setTimeout(r, BUSY_WAITS[k]));
  }
}
/**
 * Reads the vault's events from a public RPC, never from this site. The newest block and the logs come from the same node, because
 * nodes are not equally far. `work` gets a reader (each log marked with that node) and that block; if it fails, the next node starts over.
 */
export async function readVaultEvents(work: (get: (from: number, to: number) => Promise<RawLog[]>, head: number) => Promise<unknown>): Promise<void> {
  let last: unknown = null;
  for (const url of LOGS) {
    try {
      const head = Number(BigInt(await askNode<string>(url, "eth_blockNumber", [])));
      await work(async (from, to) => (await askNode<RawLog[]>(url, "eth_getLogs", [{ address: VAULT_ADDRESS, fromBlock: `0x${from.toString(16)}`, toBlock: `0x${to.toString(16)}` }])).map((l) => ({ ...l, from: url })), head);
      return;
    } catch (e) {
      if (e instanceof Gap) throw e;
      last = e;
    }
  }
  throw last instanceof Error ? last : new Error("The chain could not be reached.");
}

/** A batch where each entry may fail on its own (null). Entries an endpoint refuses, other than reverts, are asked at the next one. */
export async function rpcBatchLoose(calls: { method: string; params: unknown[] }[]): Promise<(unknown | null)[]> {
  if (calls.length === 0) return [];
  const out: (unknown | null)[] = calls.map(() => null);
  let open = calls.map((_, i) => i);
  let answered = false;
  let last: unknown = null;
  for (const url of endpointsFor(calls)) {
    try {
      const res = await post(url, open.map((i) => ({ jsonrpc: "2.0", id: i, ...calls[i] })));
      const body = (await res.json().catch(() => null)) as RpcBody[] | RpcBody | null;
      if (!Array.isArray(body)) throw new Error(typeof body?.error === "string" ? body.error : `RPC ${res.status}`);
      const settled = new Set<number>();
      for (const e of body) {
        if (typeof e.id !== "number" || !open.includes(e.id)) continue;
        if (!e.error && e.result !== undefined) out[e.id] = e.result;
        else if (typeof e.error !== "object" || (e.error.code !== 3 && !/revert/i.test(e.error.message ?? ""))) continue;
        settled.add(e.id);
      }
      if (!answered) worked(url);
      answered = true;
      open = open.filter((i) => !settled.has(i));
      if (!open.length) break;
    } catch (error) {
      last = error;
    }
  }
  if (answered) return out;
  throw last instanceof Error ? last : new Error("The chain could not be reached.");
}

/**
 * Runs a contract call as eth_call from the sender before the wallet opens, so a refusal reaches the visitor in plain words
 * (the contract's custom error) instead of a wallet's generic gas message. Only a revert is thrown; an unreachable node is not
 * a reason to stop the visitor, so it passes.
 */
export async function precheck(from: string, to: string, data: string, value?: string): Promise<void> {
  try {
    await rpcCall<string>("eth_call", [{ from, to, data, ...(value ? { value } : {}) }, "latest"]);
  } catch (e) {
    if (e instanceof ChainError && e.final) throw e;
  }
}

/**
 * Gas and EIP-1559 fees for a write, asked from the browser at a public RPC: eth_estimateGas from the sender, then the
 * latest base fee. A refusal by the contract or the node (revert, not enough ETH for gas) is thrown as a final ChainError, so
 * its reasons are shown and the wallet never opens; when no endpoint answers, nothing is sent either. A sender holding less ETH
 * than the gas can cost (eth_getBalance) is stopped here too, with both amounts in the message.
 */
export async function prepareTx(tx: { from: string; to?: string; data: string; value?: string }): Promise<TxFees> {
  const call = { from: tx.from, ...(tx.to ? { to: tx.to } : {}), data: tx.data, ...(tx.value ? { value: tx.value } : {}) };
  let estimate: string;
  let baseFee: string | undefined;
  try {
    estimate = await rpcCall<string>("eth_estimateGas", [call, "latest"]);
    const block = await rpcCall<{ baseFeePerGas?: string } | null>("eth_getBlockByNumber", ["latest", false]);
    baseFee = block?.baseFeePerGas ?? (await rpcCall<string>("eth_gasPrice", []));
  } catch (e) {
    if (e instanceof ChainError && e.final) throw e;
    if (e instanceof ChainError) throw new ChainError(`The chain refused the gas estimate, so nothing was sent: ${e.message}`, e.data, true);
    throw new Error(`${NOT_SENT} the chain did not answer the gas estimate. Try again in a moment.`);
  }
  const fees = buildTxFees(estimate, baseFee);
  // Balance check before the wallet opens: a wallet with less ETH than gas limit × max fee would refuse or fail anyway. If the
  // balance cannot be read, the wallet decides.
  const balance = await rpcCall<string>("eth_getBalance", [tx.from, "latest"]).catch(() => null);
  if (typeof balance === "string") {
    const short = gasShortfall(balance, fees, CHAIN.name);
    if (short) throw new ChainError(short, null, true);
  }
  return fees;
}

export type Read = { to: string; abi: Abi; fn: string; args?: readonly unknown[] };

export const encodeRead = (r: Read) => encodeFunctionData({ abi: r.abi, functionName: r.fn, args: r.args ?? [] } as never);

export async function read<T>(r: Read): Promise<T> {
  const raw = await rpcCall<`0x${string}`>("eth_call", [{ to: r.to, data: encodeRead(r) }, "latest"]);
  return decodeFunctionResult({ abi: r.abi, functionName: r.fn, data: raw } as never) as T;
}

/** Many reads in batches of 20; a read that fails or does not decode is null. */
export async function readMany(reads: Read[]): Promise<unknown[]> {
  const out: unknown[] = [];
  for (let i = 0; i < reads.length; i += 20) {
    const chunk = reads.slice(i, i + 20);
    const raw = await rpcBatchLoose(chunk.map((r) => ({ method: "eth_call", params: [{ to: r.to, data: encodeRead(r) }, "latest"] })));
    chunk.forEach((r, k) => {
      try {
        out.push(typeof raw[k] === "string" && (raw[k] as string).length > 2 ? decodeFunctionResult({ abi: r.abi, functionName: r.fn, data: raw[k] as `0x${string}` } as never) : null);
      } catch {
        out.push(null);
      }
    });
  }
  return out;
}

/** Waits for a transaction receipt; resolves its status. */
export type ReceiptLog = { address: string; topics: string[]; data: string };

export async function waitForReceipt(hash: string, timeoutMs = 120_000): Promise<{ ok: boolean; blockNumber: number; contractAddress: string | null; logs: ReceiptLog[]; from: string }> {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    const a = await rpcAsk<{ status: string; blockNumber: string; contractAddress: string | null; logs?: ReceiptLog[] } | null>("eth_getTransactionReceipt", [hash], false).catch(() => null);
    const r = a?.result;
    if (r) return { ok: r.status === "0x1", blockNumber: Number(BigInt(r.blockNumber)), contractAddress: r.contractAddress, logs: r.logs ?? [], from: a.from };
    await new Promise((res) => setTimeout(res, 1200));
  }
  throw new Error("No receipt yet. The transaction may still land; check the explorer.");
}

/** Plain words for a revert from the contracts, or the wallet's own message. */
export function explain(cause: unknown): string {
  const e = cause as { code?: number; message?: string; data?: unknown; cause?: unknown } | null;
  if (e?.code === 4001) return DECLINED;
  const data = e instanceof ChainError ? e.data : typeof e?.data === "string" ? e.data : errorData((e ?? {}) as { data?: unknown });
  if (data && data.length >= 10) {
    try {
      const d = decodeErrorResult({ abi: ALL_ERRORS, data: data as `0x${string}` });
      return ERROR_WORDS[d.errorName] ?? d.errorName;
    } catch {
      // not one of ours
    }
  }
  // The browser's own words for "no answer in time" and "no connection".
  const name = (e as { name?: string } | null)?.name;
  if (name === "TimeoutError" || name === "AbortError") return "The chain did not answer in time. This page keeps trying.";
  if (name === "TypeError" && /fetch|network|load failed/i.test(e?.message ?? "")) return "The chain could not be reached. Check your connection.";
  const msg = e?.message ?? "Something went wrong.";
  return msg.length > 220 ? `${msg.slice(0, 220)}…` : msg;
}
