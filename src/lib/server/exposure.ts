import "server-only";
import { CHAIN } from "@/config/brand";
import { IS_LOCAL, MONEY } from "@/config/contracts";
import { BUSY } from "@/lib/feeds/rpc-errors";
import { Purse, Spent, unlessSpent } from "@/lib/feeds/purse";
import { RpcError, TOO_LARGE, onLogNode, rpc, rpcBatch } from "@/lib/feeds/rpc";
import { TooWide } from "@/lib/feeds/rpc-errors";
import { budget, isTransfer, plainSymbol, sortMoves, tradesIn, type EventLog, type TxFacts, type WalletLog } from "@/lib/exposurerules";
import { ERC20_ABI, TOPICS, decodeCall, encodeCall, word } from "@/lib/pons";
import { getMarket, launchedAmong, readClock, timeOf } from "@/lib/server/market";
import { publicError } from "@/lib/server/public-error";

/*
 * Exposure check: what the chain tells everybody about one wallet. Read on request, answered, and forgotten: the address is not stored
 * and not logged. The RPC allows searches without a token address over 30,000 blocks (about an hour), so a check is
 * cut into such parts. The first step reads two of them, for a quick first answer; the others read more.
 * What counts as the wallet's own movement, and as a trade, is decided in exposurerules.ts.
 */
const PART = 30_000;
const PARTS = [2, 6, 8, 8];
export const STEPS = PARTS.length;
const hex = (n: number) => `0x${n.toString(16)}`;

export type Move = { tx: string; time: number; token: string; symbol: string; amount: string | null; inward: boolean; other: string; /** False when a contract the wallet had allowed made it. */ signed: boolean };
/** Reported by a transaction that somebody else signed. It carries no address and no hash on purpose, so that nothing can be copied. */
export type Apart = { time: number; symbol: string; amount: string | null; inward: boolean };
export type Trade = { tx: string; time: number; token: string; symbol: string; side: "buy" | "sell"; amount: string | null; eth: string | null };
export type Exposure = { address: string; first?: { balance: string; sent: number; contract: boolean }; from: number; to: number; moves: Move[]; apart: Apart[]; apartTotal: number; /** Neither its own nor foreign: who signed, or whether the token is a Pons token, could not be asked any more. */ unverified: Apart[]; unverifiedTotal: number; trades: Trade[]; /** What of its own is missing: transactions beyond the limit, and ones too large to read. */ left: { own: number; big: number }; /** Something of its own is or may be missing. */ cut: boolean; /** The check used up its requests or its time. */ partial: boolean };

/** The wallet's own transactions and what strangers report have separate limits, so that nobody can push a trade out of a report with rubbish. */
const MAX = { ownTx: 150, perTx: 60, others: 100 };
/** Most transactions whose signer is looked up in one step, and most extra log searches when a part of the time holds too much. */
const MAX_SIGNERS = 6_000;
const MAX_SPLITS = 14;
/** Most tokens, moved out of the wallet by strangers, whose origin is looked up in one step. */
const MAX_TOKENS = 300;

/** Tokens of its own movements that get a name and an amount, newest first. */
const MAX_NAMED = 80;
/**
 * What one step of a check may cost, see purse.ts. A part is set aside for the question which tokens Pons made: without that answer a
 * movement cannot be put on either side.
 */
const COST = { requests: 120, ms: 40_000, aside: { requests: 15, ms: 10_000 } };

type Call = { method: string; params: unknown[] };
/** One of the public nodes takes large batches, which spares the official one. Used for what never changes, and for names. Not on a local fork. */
const large = IS_LOCAL ? undefined : CHAIN.fallbackRpcs[0];

async function signersOf(hashes: string[], node: string, purse: Purse): Promise<Map<string, { from: string; value: string }>> {
  type Tx = { from: string; value: string } | null;
  const out = new Map<string, { from: string; value: string }>();
  const ask = async (list: string[], size: number, at: string | undefined, together: number) => {
    const parts = Array.from({ length: Math.ceil(list.length / size) }, (_, i) => list.slice(i * size, (i + 1) * size));
    for (let i = 0; i < parts.length; i += together)
      await Promise.all(
        parts.slice(i, i + together).map(async (part) => {
          const r = await rpcBatch<Tx>(part.map((h) => ({ method: "eth_getTransactionByHash", params: [h] })), { maxBytes: 12_000_000, node: at, purse });
          part.forEach((h, k) => r[k] && out.set(h, { from: r[k].from.toLowerCase(), value: r[k].value }));
        }),
      );
  };
  if (large) await ask(hashes, 100, large, 4).catch(() => undefined);
  if (purse.empty) return out;
  // The node that gave the logs has every transaction in them. It is asked for what is still open.
  const open = hashes.filter((h) => !out.has(h));
  if (open.length > 400 && large) throw new Error("busy: the other node did not answer");
  if (open.length) await ask(open, 20, node, 1).catch(unlessSpent(undefined));
  return out;
}
type Name = { symbol: string; decimals: number | null };
/** With this much gas a token can answer with about 250,000 characters, so ten tokens fit into one answer whatever they say. */
const NAME_GAS = "0xea60";
const NAMES = { together: 10, maxBytes: 8_000_000 };
/**
 * Symbol and decimals as the tokens tell them. Each is asked in a call of its own with little gas. A batch that fails is asked again token
 * by token, so that one bad token only hurts itself. `mustAnswer`: a busy node is then an error to retry, not a missing name.
 */
async function namesOf(tokens: string[], node: string, mustAnswer: boolean, purse: Purse): Promise<Map<string, Name>> {
  const out = new Map<string, Name>();
  const short = (r: string | null | undefined) => (r && r.length <= 1_000 ? r : null);
  const ask = async (part: string[]) => {
    const view = (t: string, fn: string): Call => ({ method: "eth_call", params: [{ to: t, data: encodeCall(ERC20_ABI, fn), gas: NAME_GAS }, "latest"] });
    const r = await rpcBatch<string>(part.flatMap((t) => [view(t, "symbol"), view(t, "decimals")]), { maxBytes: NAMES.maxBytes, node: large ?? node, purse });
    part.forEach((t, k) => {
      const d = decodeCall<number>(ERC20_ABI, "decimals", short(r[k * 2 + 1]));
      out.set(t, { symbol: plainSymbol(decodeCall<string>(ERC20_ABI, "symbol", short(r[k * 2])), t), decimals: d !== null && Number(d) <= 36 ? Number(d) : null });
    });
  };
  /** A busy node: an error for the wallet's own tokens, "unknown" for the rest. Asking one by one would only add to it. */
  const busy = (e: unknown) => {
    if (e instanceof Spent) return true;
    const is = e instanceof RpcError && e.status === 429;
    if (is && mustAnswer) throw e;
    return is;
  };
  // Money goes by its address, never by what a token says about itself.
  for (const t of tokens) if (MONEY[t]) out.set(t, MONEY[t]);
  const open = tokens.filter((t) => !out.has(t));
  const parts = Array.from({ length: Math.ceil(open.length / NAMES.together) }, (_, i) => open.slice(i * NAMES.together, (i + 1) * NAMES.together));
  for (let i = 0; i < parts.length; i += 3)
    await Promise.all(
      parts.slice(i, i + 3).map((part) =>
        ask(part).catch(async (e) => {
          if (!busy(e)) for (const t of part) await ask([t]).catch(busy);
        }),
      ),
    );
  return out;
}

const tokensOf = (list: WalletLog[]) => [...new Set(list.map((l) => l.address.toLowerCase()))];
type Receipt = { logs: EventLog[] } | null;
/** Null for a receipt that is too large to read, undefined for one that the check did not get to. */
async function receiptsOf(hashes: string[], node: string, purse: Purse): Promise<(EventLog[] | null | undefined)[]> {
  const out: (EventLog[] | null | undefined)[] = [];
  const one = (h: string): Call => ({ method: "eth_getTransactionReceipt", params: [h] });
  const alone = async (h: string) => {
    const r = await rpc<Receipt>("eth_getTransactionReceipt", [h], { maxBytes: 4_000_000, node, purse }).catch((e) => {
      if (e instanceof RpcError && e.status !== 429 && e.message === TOO_LARGE) return "large" as const;
      throw e;
    });
    if (r === "large") return null;
    // The node gave a log of this transaction, so it must know the receipt. Nothing is a failed read.
    if (!r) throw new Error("A receipt is missing.");
    return r.logs;
  };
  for (let i = 0; i < hashes.length; i += 25) {
    const part = hashes.slice(i, i + 25);
    const r = await rpcBatch<Receipt>(part.map(one), { maxBytes: 8_000_000, node: large ?? node, purse }).catch(() => part.map(() => null));
    for (const [k, h] of part.entries()) out.push(r[k]?.logs ?? (await alone(h).catch(unlessSpent(undefined))));
  }
  return out;
}

export async function exposure(address: string, step: number, head: number | null) {
  const purse = new Purse(COST.requests, COST.ms, COST.aside);
  try {
    return await onLogNode((node) => exposureAt(node, address, step, head, purse));
  } catch (e) {
    // Not even the beginning could be read. The page asks again a little later.
    if (e instanceof Spent) throw new RpcError(BUSY, false, null, 429);
    throw e;
  }
}
async function exposureAt(node: string, address: string, step: number, head: number | null, purse: Purse): Promise<Exposure & { head: number }> {
  const a = address.toLowerCase();
  const c = await readClock(node, purse);
  // Later steps go on from the block of the first one. They end far below the newest block, so a node some blocks behind can answer them.
  const known = head !== null && head > c.head - 200_000 && head <= (step ? c.head + 5_000 : c.safe);
  const top = known ? head : c.safe;
  const parts = PARTS[step];
  const last = top - PARTS.slice(0, step).reduce((n, x) => n + x, 0) * PART;
  // First, because it cannot be left out.
  let first: Exposure["first"];
  if (step === 0) {
    const [balance, sent, code] = await rpcBatch<string>([{ method: "eth_getBalance", params: [a, "latest"] }, { method: "eth_getTransactionCount", params: [a, "latest"] }, { method: "eth_getCode", params: [a, "latest"] }], { purse });
    if (balance === null || sent === null || code === null) throw new Error("The chain did not answer.");
    first = { balance: String(Number(BigInt(balance)) / 1e18), sent: Number(BigInt(sent)), contract: code.length > 2 && !code.startsWith("0xef0100") };
  }

  let cut = false;
  let splits = MAX_SPLITS;
  /** One part of the time. Where it holds too much for one answer it is halved, newest half first, as long as the extra searches last. */
  const search = async (topics: (string | null)[], from: number, to: number): Promise<WalletLog[]> => {
    try {
      return await rpc<WalletLog[]>("eth_getLogs", [{ topics, fromBlock: hex(from), toBlock: hex(to) }], { node, maxBytes: 12_000_000, purse });
    } catch (e) {
      if (e instanceof Spent) return [];
      if (!(e instanceof TooWide) || to === from) throw e;
      if (splits <= 0) {
        cut = true;
        return [];
      }
      splits--;
      const middle = Math.floor((from + to) / 2);
      return [...(await search(topics, middle + 1, to)), ...(await search(topics, from, middle))];
    }
  };
  const jobs: Promise<WalletLog[]>[] = [];
  for (let i = 0; i < parts; i++) {
    const [from, to] = [Math.max(0, last - PART * (i + 1) + 1), Math.max(0, last - PART * i)];
    jobs.push(search([TOPICS.transfer, word(a)], from, to), search([TOPICS.transfer, null, word(a)], from, to));
  }
  // One part that fails makes the step fail, so nothing is silently missing.
  const seen = new Map<string, WalletLog>();
  for (const l of (await Promise.all(jobs)).flat()) if (isTransfer(l)) seen.set(`${l.transactionHash}/${l.logIndex}`, l);

  /* ---- who signed comes first, then the limits, then what really happened in what the wallet signed ---- */
  const block = (l: WalletLog) => Number(BigInt(l.blockNumber));
  const newest = [...seen.values()].sort((x, y) => block(y) - block(x));
  const hashes = [...new Set(newest.map((l) => l.transactionHash))].slice(0, MAX_SIGNERS);
  const signers = await signersOf(hashes, node, purse);
  const strange = newest.filter((l) => signers.has(l.transactionHash)).filter((l) => signers.get(l.transactionHash)!.from !== a && l.topics[1].toLowerCase() === word(a) && BigInt(l.data) > 0n);
  const makers = tokensOf(strange);
  purse.open();
  const made = await launchedAmong(makers.slice(0, MAX_TOKENS), purse);
  const honest = new Set([...made].filter(([, yes]) => yes).map(([t]) => t));
  // Without its signer, or without the answer about its token, a movement can be put on neither side.
  const open = new Set([...newest.filter((l) => !signers.has(l.transactionHash)), ...strange.filter((l) => !made.has(l.address.toLowerCase()))]);
  if (open.size) cut = true;
  const sorted = newest.filter((l) => !open.has(l));
  const { mine, others, othersTotal, left } = budget(a, sorted, new Map([...signers].map(([h, t]) => [h, t.from])), MAX, honest);
  let signed = [...new Set(mine.map((l) => l.transactionHash))];
  const receipts = await receiptsOf(signed, node, purse);
  const txs = new Map<string, TxFacts>();
  signed.forEach((h, i) => {
    const logs = receipts[i];
    if (logs) txs.set(h, { from: a, value: BigInt(signers.get(h)!.value), logs });
  });
  left.big += receipts.filter((x) => x === null).length;
  left.own += receipts.filter((x) => x === undefined).length;
  signed = signed.filter((h) => txs.has(h));
  cut ||= left.own + left.big > 0;
  for (const l of others) if (!txs.has(l.transactionHash)) txs.set(l.transactionHash, { from: signers.get(l.transactionHash)!.from, value: 0n, logs: [] });
  const kept = [...mine.filter((l) => txs.has(l.transactionHash)), ...others];
  const { own, apart } = sortMoves(a, kept, txs, honest);
  own.sort((x, y) => block(y.log) - block(x.log));

  /* ---- names and decimals ---- */
  // What the wallet moved itself first and apart, so that no token of a stranger can stand in its way.
  const mineTokens = tokensOf(own.map((o) => o.log));
  const itsOwn = new Set(mineTokens);
  const names = await namesOf(mineTokens.slice(0, MAX_NAMED), node, true, purse);
  for (const [t, n] of await namesOf(tokensOf(apart).filter((t) => !itsOwn.has(t)).slice(0, 100), node, false, purse)) names.set(t, n);
  const name = (t: string) => names.get(t) ?? { symbol: plainSymbol(null, t), decimals: null };
  /** Null when the token did not say how it counts: a guess could be wrong by any factor. */
  const units = (raw: bigint, t: string) => {
    const d = name(t).decimals;
    return d === null ? null : String(Number(raw) / 10 ** d);
  };

  const reported = (l: WalletLog): Apart => ({ time: time(l), symbol: name(l.address.toLowerCase()).symbol, amount: units(BigInt(l.data), l.address.toLowerCase()), inward: inwardOf(l) });
  // Most answers carry the time of the block. Where it is missing it is worked out from the speed of the chain.
  const about = timeOf(c);
  const time = (l: WalletLog) => Number(BigInt(l.blockTimestamp || "0x0")) || about(Number(BigInt(l.blockNumber)));
  const inwardOf = (l: WalletLog) => l.topics[2].toLowerCase() === word(a);
  const moves = own.map(({ log: l, how }): Move => {
    const t = l.address.toLowerCase();
    const inward = inwardOf(l);
    return { tx: l.transactionHash, time: time(l), token: t, symbol: name(t).symbol, amount: units(BigInt(l.data), t), inward, other: `0x${(inward ? l.topics[1] : l.topics[2]).slice(-40).toLowerCase()}`, signed: how === "signed" };
  });
  const when = new Map(kept.map((l) => [l.transactionHash, time(l)]));
  const trades = signed.flatMap((h) => {
    const t = txs.get(h)!;
    return tradesIn(a, t).map((x): Trade => ({ tx: h, time: when.get(h)!, token: x.token, symbol: name(x.token).symbol, side: x.side, amount: units(x.raw, x.token), eth: x.side === "buy" && t.value > 0n ? String(Number(t.value) / 1e18) : null }));
  });

  return { address: a, ...(first ? { first } : {}), head: top, from: about(Math.max(0, last - PART * parts)), to: about(last), moves, apart: apart.map(reported), apartTotal: othersTotal, unverified: [...open].slice(0, MAX.others).map(reported), unverifiedTotal: open.size, trades, left, cut: cut || purse.empty, partial: purse.empty };
}

/*
 * Wallets that signed one of the newest trades, as examples. They are public in the block that was just made; nothing is known about them.
 * Each was checked with the same code that a visitor's check uses, so it shows at least one trade and is not cut off.
 */
type Example = { address: string; symbol: string; tx: string };
let examples: { at: number; list: Example[] } = { at: 0, list: [] };
let looking: Promise<void> | null = null;
const FRESH = 10 * 60_000;
async function findExamples() {
  const feed = (await getMarket()).feed;
  const signers = await rpcBatch<{ from: string }>(feed.slice(0, 20).map((f) => ({ method: "eth_getTransactionByHash", params: [f.tx] })));
  const list: Example[] = [];
  const tried = new Set<string>();
  for (const [i, f] of feed.slice(0, 20).entries()) {
    const address = signers[i]?.from.toLowerCase();
    if (!address || tried.has(address) || tried.size >= 14 || list.length >= 3) continue;
    tried.add(address);
    const e = await exposure(address, 0, null).catch(() => null);
    const traded = e && !e.cut ? e.trades.find((t) => !MONEY[t.token]) : undefined;
    if (traded) list.push({ address, symbol: traded.symbol, tx: f.tx });
  }
  if (list.length) examples = { at: Date.now(), list };
}
/** The present list. A new one is looked for in the background, because that takes some seconds. */
export async function exampleWallets(): Promise<{ list: Example[]; looking: boolean }> {
  if (Date.now() - examples.at > FRESH)
    looking ??= findExamples()
      .catch((e) => void publicError("examples", e))
      .finally(() => (looking = null));
  // An old example may have no trade left in the hours that a check reads.
  return { list: Date.now() - examples.at < 6 * FRESH ? examples.list : [], looking: looking !== null };
}
