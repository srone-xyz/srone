import "server-only";
import { privateKeyToAccount, type PrivateKeyAccount } from "viem/accounts";
import { decodeErrorResult, decodeFunctionResult, encodeEventTopics, encodeFunctionData, keccak256, parseAbi } from "viem";
import { CHAIN } from "@/config/brand";
import { IS_LOCAL, PONS, RULES, VAULT_ADDRESS, VERIFIER_ADDRESS, vaultLive } from "@/config/contracts";
import { endpoints } from "@/lib/feeds/endpoints";
import { RpcError, rpc } from "@/lib/feeds/rpc";
import { GAS_LIMIT, GRACE, feeFor, groupOf, orderOf, readWish, roundEnd, type Round, type Wish } from "@/lib/relayrules";
import { publicError } from "@/lib/server/public-error";
import { readCappedResponse } from "@/lib/server/capped";
import { FailLimit, addTo, type Place } from "@/lib/faillimit";
import { hidden } from "@/lib/ratelimit";
import { getStore } from "@/lib/server/store";
import { VAULT_ABI, callData } from "@/lib/sronevault";
import { hex32 } from "@/lib/zk/field";
import { amountOf, assetOf, contextOf, type Hex, type Order, type Spend } from "@/lib/zk/spend";

/*
 * The relayer: this site's own wallet, which sends finished vault transactions so that the holder's wallet does not appear. It is repaid
 * from the notes. It can send to one contract and four functions only, checks each transaction on the chain first, and never spends more
 * gas in a day than its cap. Its key comes from the environment and is never logged. Without a key it is off, and withdrawals can be sent
 * by any wallet.
 *
 * It keeps waiting shared exits in memory only: after a restart they are gone, and their holders withdraw again. Run one instance.
 */
const KEY = /^0x[0-9a-fA-F]{64}$/;
let account: PrivateKeyAccount | null | undefined;
function signer(): PrivateKeyAccount | null {
  if (account !== undefined) return account;
  const key = (process.env.SRONE_RELAYER_KEY ?? "").trim();
  account = KEY.test(key) ? privateKeyToAccount(key as Hex) : null;
  return account;
}
/** Most gas money the relayer may lose in one day (UTC), in wei: what its fees did not pay back. Default 0.02 ETH. */
const dailyCap = () => {
  const v = (process.env.SRONE_RELAYER_DAILY_ETH ?? "").trim();
  return /^\d(\.\d{1,6})?$/.test(v) ? BigInt(Math.round(Number(v) * 1e6)) * 10n ** 12n : 2n * 10n ** 16n;
};
/** Rounds of shared exits last an hour. A local test run may shorten them. */
const ROUND = (IS_LOCAL && Number(process.env.SRONE_TEST_ROUND)) || 3600;

export class Refused extends Error {}
const gweiOf = (wei: bigint) => Number(wei / 10n ** 9n);
const day = () => `relayer:spent:${new Date(Date.now()).toISOString().slice(0, 10)}`;
/** Kept on globalThis: Next may load this file once per bundle, and two queues would hand out the same transaction number twice. */
type Open = { nonce: number; hashes: Hex[]; maxFee: bigint; tip: bigint };
type State = { local: Map<string, number>; queue: Promise<unknown>; waiting: Map<string, Waiting>; /** Rounds that ended without a payment, for the page. */ dropped: Dropped[]; openRounds: Map<string, Round>; timer: ReturnType<typeof setInterval> | null; sending: boolean; /** Requests in line. */ line: number; /** Our transaction that has not landed. */ open: Open | null; /** Places of visitors in waiting rounds. */ held: Map<string, Held> };
const g0 = globalThis as typeof globalThis & { __sroneRelayer?: State };
const state: State = (g0.__sroneRelayer ??= { local: new Map(), queue: Promise.resolve(), waiting: new Map(), openRounds: new Map(), dropped: [], timer: null, sending: false, line: 0, open: null, held: new Map() });
const { local, waiting, openRounds, dropped } = state;
/** Gas money of today that no fee has paid back, in gwei. A transaction counts with the most it could cost from before it is sent until its receipt is read. */
export async function spentToday(add = 0, k = day()): Promise<number> {
  const store = getStore();
  if (store) return add ? addTo(store, k, add, 172_800) : Math.max(0, Number((await store.get(k)) ?? 0));
  const n = Math.max(0, (local.get(k) ?? 0) + add);
  local.set(k, n);
  return n;
}

/* ---- prices ---- */
let price = { at: 0, wei: 0n };
async function gasPrice(oldest = 10_000): Promise<bigint> {
  // The base fee is what this chain charges; tips are sent as zero.
  if (Date.now() - price.at > oldest) {
    const b = await rpc<{ baseFeePerGas?: string } | null>("eth_getBlockByNumber", ["latest", false]);
    if (!b?.baseFeePerGas) throw new Error("No base fee in the block.");
    price = { at: Date.now(), wei: BigInt(b.baseFeePerGas) };
  }
  return price.wei;
}

export type RelayStatus = { on: boolean; why: string | null; address: Hex | null; fees: Record<"buy" | "sell" | "withdraw" | "together", string> | null; rounds: (Round & { waiting: number })[]; dropped: Dropped[] };
/** A round that ended without a payment. `why` is one of our own sentences. */
export type Dropped = { size: string; closes: number; why: string };
export async function relayStatus(): Promise<RelayStatus> {
  const s = signer();
  if (!vaultLive()) return { on: false, why: "The vault is not deployed yet.", address: null, fees: null, rounds: [], dropped };
  if (!s) return { on: false, why: "The relayer is not configured on this site yet.", address: null, fees: null, rounds: [], dropped };
  try {
    const p = await gasPrice();
    const fees = { buy: feeFor("buy", p), sell: feeFor("sell", p), withdraw: feeFor("withdraw", p), together: feeFor("together", p) };
    const address = s.address.toLowerCase() as Hex;
    const base = { address, fees: Object.fromEntries(Object.entries(fees).map(([k, v]) => [k, v.toString()])) as RelayStatus["fees"], rounds: rounds(address, fees.together), dropped };
    if (Object.values(fees).some((f) => f > RULES.maxFee)) return { ...base, on: false, why: "Gas costs more right now than the vault lets a relayer take." };
    if (BigInt(await rpc<string>("eth_getBalance", [address, "latest"])) < GAS_LIMIT.one * p) return { ...base, on: false, why: "The relayer's wallet is out of ETH." };
    if (BigInt(await spentToday()) * 10n ** 9n >= dailyCap()) return { ...base, on: false, why: "The relayer has reached its limit for today." };
    return { ...base, on: true, why: null };
  } catch (e) {
    publicError("relayer", e);
    return { on: false, why: "The relayer cannot reach the chain.", address: null, fees: null, rounds: [], dropped };
  }
}

/* ---- sending ---- */
const REVERTS = VAULT_ABI.filter((x) => x.type === "error");
export type Sent = { hash: Hex };
/** The contract's own refusal, passed on by name so that the page can explain it. */
function refusal(e: unknown): Refused | null {
  if (!(e instanceof RpcError) || !e.revert) return null;
  try {
    return new Refused(decodeErrorResult({ abi: REVERTS, data: e.data as Hex }).errorName);
  } catch {
    return new Refused("BadProof");
  }
}

/** The connection was never made, so the request cannot have arrived. */
const NEVER = /ECONNREFUSED|ENOTFOUND|EAI_AGAIN|UND_ERR_CONNECT_TIMEOUT/;
/**
 * Raw transactions go to one endpoint after another until one takes them. "already known" is fine: it is the same transaction. Returns ""
 * when one took it, "silent" when one may have taken it but its answer is missing, or why all of them refused.
 */
async function broadcast(raw: Hex): Promise<"" | "silent" | "number" | "price" | "refused"> {
  let why: "number" | "price" | "refused" = "refused";
  let silent = false;
  for (const url of endpoints()) {
    try {
      const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_sendRawTransaction", params: [raw] }), cache: "no-store", signal: AbortSignal.timeout(15_000) });
      const body = JSON.parse((await readCappedResponse(res, 100_000)) ?? "{}") as { result?: string; error?: { message?: string } };
      const said = body.error?.message ?? "";
      if (body.result || /already known|already imported/i.test(said)) return "";
      if (/nonce/i.test(said)) why = "number";
      else if (/base fee|underpriced/i.test(said)) why = "price";
      else if (!said || /time[d ]*out|internal/i.test(said)) silent = true;
    } catch (e) {
      if (!NEVER.test(String((e as { cause?: { code?: string } }).cause?.code))) silent = true;
    }
  }
  return silent ? "silent" : why;
}

/** One transaction at a time, so that two never get the same number. Across instances a lock in the shared store does the same. */
function inTurn<T>(work: () => Promise<T>, always = false): Promise<T> {
  // A long line would only let everybody wait. Whoever is turned away here has lost nothing: the same proof works a moment later.
  if (state.line >= LINE && !always) return Promise.reject(new Refused("The relayer has many transactions before yours. Nothing was sent. Try again in a minute."));
  state.line++;
  const run = state.queue.then(async () => {
    const store = getStore();
    if (!store) return work();
    const me = crypto.randomUUID();
    const until = Date.now() + 60_000;
    while (!(await store.setNx("relayer:lock", me, 90))) {
      if (Date.now() > until) throw new Refused("The relayer is busy. Try again in a minute.");
      await new Promise((r) => setTimeout(r, 500));
    }
    try {
      return await work();
    } finally {
      await store.delIf("relayer:lock", me).catch(() => undefined);
    }
  });
  state.queue = run.catch(() => undefined).finally(() => void state.line--);
  return run;
}

type Receipt = { status: string; gasUsed: string; effectiveGasPrice?: string; logs?: { address: string; topics: Hex[]; data: Hex }[] } | null;
const LINE = 25;
const count = async (at: "latest" | "pending") => Number(BigInt(await rpc<string>("eth_getTransactionCount", [signer()!.address, at])));
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The receipt of whichever of these transactions landed. */
async function landed(hashes: Hex[], ms: number): Promise<{ hash: Hex; r: NonNullable<Receipt> } | null> {
  for (const until = Date.now() + ms; ; ) {
    for (const hash of hashes) {
      const r = await rpc<Receipt>("eth_getTransactionReceipt", [hash]).catch(() => null);
      if (r) return { hash, r };
    }
    if (Date.now() > until) return null;
    await pause(400);
  }
}

/**
 * Makes room for the next transaction number. A transaction of ours that cannot land, because gas became dearer than it may pay,
 * would hold up everybody behind it. It is replaced by an empty one to ourselves, at a price that lands. The same after a restart, when
 * this process does not know what is waiting. The note in a replaced transaction was never touched.
 */
async function clearWay(): Promise<number> {
  const s = signer()!;
  for (let round = 0; round < 4; round++) {
    const [next, pending] = [await count("latest"), await count("pending")];
    if (state.open && state.open.nonce < next) state.open = null;
    if (pending <= next && !state.open) return next;
    if (round === 0 && (await waitFor(next))) continue;
    const wei = await gasPrice(0);
    const old = state.open?.nonce === next ? state.open : null;
    // Only the base fee is charged, so a high ceiling costs nothing.
    const maxFee = [wei * 50n, (old?.maxFee ?? 0n) * 2n].reduce((a, b) => (a > b ? a : b));
    const tip = (old?.tip ?? 0n) + 1n;
    const raw = await s.signTransaction({ chainId: CHAIN.id, type: "eip1559", to: s.address, value: 0n, nonce: next, gas: 21_000n, maxFeePerGas: maxFee, maxPriorityFeePerGas: tip });
    // The same object stays, so that whoever waits for the first transaction sees everything that was sent with its number.
    if (old) Object.assign(old, { maxFee, tip }).hashes.push(keccak256(raw));
    else state.open = { nonce: next, hashes: [keccak256(raw)], maxFee, tip };
    await broadcast(raw);
    if (await waitFor(next)) await spentToday(gweiOf(21_000n * wei));
  }
  throw new Refused("An earlier transaction of the relayer is stuck. Nothing was sent. Withdrawals work with any wallet.");
}
/** True once the transaction with this number is on the chain. */
async function waitFor(nonce: number): Promise<boolean> {
  for (const until = Date.now() + 5_000; Date.now() < until; await pause(400)) if ((await count("latest")) > nonce) return true;
  return false;
}

/** Refused on the chain itself, although the check before sending had passed. The relayer paid for it. */
class Failed extends Refused {}
/** Sent and then replaced, because it could not land any more. Nobody's fault. */
class TakenBack extends Refused {}
/** Sent, and nothing that we can read says what became of it. It may still count. */
export class Unsure extends Refused {
  readonly unsure = true;
  readonly hash: Hex;
  constructor(hash: Hex) {
    super("The transaction was sent, but it is not confirmed yet. It may still count, so look at your balance and history in the vault first.");
    this.hash = hash;
  }
}
const SKIPPED = encodeEventTopics({ abi: VAULT_ABI, eventName: "Skipped" } as never)[0] as Hex;

/** `data` comes only from callData in sronevault.ts. `places` is above 1 for a shared exit, where each valid place pays its part of the fee. */
async function send(data: Hex, fee: bigint, limit: bigint, places = 1): Promise<Sent & { skipped: number[] }> {
  const s = signer();
  if (!s || !vaultLive()) throw new Refused("The relayer is off.");
  return inTurn(async () => {
    for (let attempt = 0; attempt < 2; attempt++) {
      const today = day();
      if (BigInt(await spentToday(0, today)) * 10n ** 9n >= dailyCap()) throw new Refused(CAP);
      const nonce = await clearWay();
      const wei = await gasPrice(0);
      // Tried on the chain's present state as late as possible, so that little can change before it lands.
      let gas: bigint;
      try {
        gas = BigInt(await rpc<string>("eth_estimateGas", [{ from: s.address, to: VAULT_ADDRESS, data }, "latest"]));
      } catch (e) {
        throw refusal(e) ?? e;
      }
      if (gas > limit) throw new Refused("This transaction needs more gas than the relayer pays for.");
      if (fee < gas * wei) throw new Refused("The fee does not cover the gas any more. Make the transaction again.");
      const [gasLimit, maxFee] = [(gas * 12n) / 10n, wei * 2n];
      // The most it can cost is set aside first, so the day's limit holds whatever happens on the chain.
      const most = gweiOf(gasLimit * maxFee) + 1;
      if (BigInt(await spentToday(most, today)) * 10n ** 9n > dailyCap()) {
        await spentToday(-most, today);
        throw new Refused(CAP);
      }
      const raw = await s.signTransaction({ chainId: CHAIN.id, type: "eip1559", to: VAULT_ADDRESS as Hex, data, value: 0n, nonce, gas: gasLimit, maxFeePerGas: maxFee, maxPriorityFeePerGas: 0n });
      const no = await broadcast(raw);
      if (no && no !== "silent") {
        await spentToday(-most, today);
        // Another node was further, or the price has just moved: look again, once.
        if (no !== "refused" && attempt === 0) continue;
        throw new Error("No endpoint took the transaction.");
      }
      const hash = keccak256(raw);
      const mine: Open = { nonce, hashes: [hash], maxFee, tip: 0n };
      state.open = mine;
      // From here on it may be on the chain. Only a receipt says what happened: ours, or that of the empty transaction which took its number.
      // No receipt at all is no answer, and then the money stays set aside.
      let end: Awaited<ReturnType<typeof landed>>;
      try {
        // Wait here, so that the next one counts on this one.
        end = await landed([hash], 12_000);
        if (!end) {
          // It cannot land. Take its number away, so that the visitor knows for sure that nothing will happen later.
          await clearWay();
          end = await landed(mine.hashes, 4_000);
        }
      } catch (e) {
        publicError("relayer: after sending", e);
        throw new Unsure(hash);
      }
      if (!end) throw new Unsure(hash);
      if (end.hash !== hash) {
        await spentToday(-most, today).catch(() => undefined);
        console.info(`[srone] relayer: transaction ${nonce} was replaced`);
        throw new TakenBack("This could not land in time, so the relayer took it back. Nothing moved. Make the transaction again.");
      }
      state.open = null;
      const worked = end.r.status === "0x1";
      const paid = gweiOf(BigInt(end.r.gasUsed) * BigInt(end.r.effectiveGasPrice ?? `0x${wei.toString(16)}`));
      const skipped = worked ? (end.r.logs ?? []).filter((l) => l.address.toLowerCase() === VAULT_ADDRESS && l.topics[0] === SKIPPED).map((l) => Number(BigInt(l.data === "0x" ? l.topics[1] : l.data))) : [];
      const back = worked ? gweiOf((fee * BigInt(places - skipped.length)) / BigInt(places)) : 0;
      // If the store does not answer now, too much stays counted. The result for the visitor is known all the same.
      await spentToday(Math.max(0, paid - back) - most, today).catch(() => undefined);
      if (!worked) throw new Failed("The transaction reached the chain, but the vault refused it there. Nothing moved.");
      return { hash, skipped };
    }
    throw new Error("No endpoint took the transaction.");
  }, places > 1);
}
const CAP = "The relayer has reached its limit for today. Withdrawals work with any wallet.";

/* ---- visitors whose transactions fail on the chain. Only a scrambled form of the address is kept, until two hours after the day. ---- */
const fails = new FailLimit(async (key, by, day) => {
  const k = `relayer:failed:${day}:${hidden(key, day)}`;
  const store = getStore();
  // Two hours more than the day: a round that began before midnight still finds its counter.
  if (store) return addTo(store, k, by, Math.max(60, (day + 1) * 86_400 + 7_200 - Math.floor(Date.now() / 1000)));
  if (local.size > 5_000) for (const old of local.keys()) if (old.startsWith("relayer:failed:") && Number(old.split(":")[2]) < day - 1) local.delete(old);
  const n = Math.max(0, (local.get(k) ?? 0) + by);
  local.set(k, n);
  return n;
});
const ENOUGH = "Too many transactions from your network are still waiting, or failed on the chain today at the relayer's cost. It takes more after your shared exits, or tomorrow. Withdrawals work with any wallet.";

/** One place per visitor and round, however many withdrawals the visitor has in it. */
type Held = { key: string; visitor: string; place: Promise<Place | null>; /** Withdrawals in the round, and joins that are being checked. */ uses: number; /** Used up by a failure. */ kept: boolean };
/** Nothing is awaited between looking and writing, so joins that arrive together share one place or each take their own. */
function claim(round: string, visitor: string): Held {
  const key = `${round}|${visitor}`;
  let h = state.held.get(key);
  if (!h) {
    state.held.set(key, (h = { key, visitor, place: fails.reserve(visitor), uses: 0, kept: false }));
    h.place.catch(() => undefined);
  }
  h.uses++;
  return h;
}
const forget = (h: Held) => void (state.held.get(h.key) === h && state.held.delete(h.key));
async function letGo(h: Held | null | undefined) {
  if (!h || --h.uses > 0) return;
  forget(h);
  if (!h.kept) await (await h.place.catch(() => null))?.giveBack();
}
/** The place does not come back. Whoever joins the same round again needs a new one. */
function keep(h: Held) {
  h.kept = true;
  forget(h);
}

/** `visitor` is the network a request came from, or null when this server cannot tell visitors apart. */
export async function relay(body: unknown, visitor: string | null = null): Promise<Sent> {
  const s = signer();
  if (!s || !vaultLive()) throw new Refused("The relayer is off.");
  const w = readWish(body, { relayer: s.address, now: Math.floor(Date.now() / 1000) });
  if ("error" in w) throw new Refused(w.error);
  const go = async (): Promise<Sent> => ({ hash: (await send(dataFor(w), w.kind === "withdraw" ? w.payment.fee : w.trade.fee, GAS_LIMIT.one)).hash });
  if (!visitor) return go();
  const t = await fails.take(visitor);
  if (t === "busy") throw new Refused("Another transaction from your network is still on its way. Nothing was sent. Try again in a moment.");
  if (t === "limit") throw new Refused(ENOUGH);
  try {
    const done = await go();
    await t.place.giveBack().catch(() => undefined);
    return done;
  } catch (e) {
    // The place stays taken when the relayer has paid for nothing, or may have.
    if (!(e instanceof Failed || e instanceof Unsure)) await t.place.giveBack().catch(() => undefined);
    throw e;
  } finally {
    t.done();
  }
}
const dataFor = (w: Wish): Hex => (w.kind === "withdraw" ? callData.withdraw(w.spend, w.payment) : w.kind === "buy" ? callData.buy(w.spend, w.trade) : callData.sell(w.spend, w.trade));

/* ---- shared exits ---- */
type Entry = { spend: Spend; to: Hex; /** The visitor's place, in memory until the round is over. */ held?: Held | null };
type Waiting = { round: Round; entries: Entry[]; /** How often it was sent and did not work. */ tries?: number };
const keyOf = (size: string, deadline: string) => `${size}/${deadline}`;

/** The running round of each size. Its values stay as they are until it ends, also when gas prices move. */
function rounds(feeTo: Hex, fee: bigint) {
  const now = Math.floor(Date.now() / 1000);
  const closes = roundEnd(now, ROUND);
  return RULES.sizes.map((size) => {
    const k = keyOf(size.toString(), String(closes + GRACE));
    let r = openRounds.get(k);
    if (!r) {
      for (const [old, o] of openRounds) if (o.closes + GRACE < now) openRounds.delete(old);
      openRounds.set(k, (r = { size: size.toString(), fee: fee.toString(), feeTo, deadline: String(closes + GRACE), closes }));
    }
    return { ...r, waiting: waiting.get(k)?.entries.length ?? 0 };
  });
}

const CHECK = parseAbi(["function verify(bytes proof, bytes32[] publicInputs) view returns (bool)"]);
async function proofOk(spend: Spend, order: Order): Promise<boolean> {
  const inputs = [spend.root, hex32(BigInt(assetOf(order))), hex32(amountOf(order)), hex32(contextOf({ chainId: CHAIN.id, vault: VAULT_ADDRESS as Hex }, order)), spend.nullifiers[0], spend.nullifiers[1], spend.change, spend.inner];
  try {
    const data = encodeFunctionData({ abi: CHECK, functionName: "verify", args: [spend.proof, inputs] });
    return decodeFunctionResult({ abi: CHECK, functionName: "verify", data: await rpc<Hex>("eth_call", [{ to: VERIFIER_ADDRESS, data }, "latest"]) });
  } catch (e) {
    if (e instanceof RpcError && e.revert) return false;
    throw e;
  }
}
const ask = async (fn: string, args: unknown[]) => decodeFunctionResult({ abi: VAULT_ABI, functionName: fn, data: await rpc<Hex>("eth_call", [{ to: VAULT_ADDRESS, data: encodeFunctionData({ abi: VAULT_ABI, functionName: fn, args } as never) }, "latest"]) } as never) as unknown;
const isSpent = async (s: Spend) => (await Promise.all(s.nullifiers.map((n) => ask("spent", [n])))).some(Boolean);

export async function joinRound(e: { spend: Spend; to: Hex } & { size: bigint; deadline: bigint }, visitor: string | null = null): Promise<{ waiting: number; closes: number }> {
  if (!signer() || !vaultLive()) throw new Refused("The relayer is off.");
  const k = keyOf(e.size.toString(), e.deadline.toString());
  const round = openRounds.get(k);
  if (!round || round.closes * 1000 < Date.now()) throw new Refused("This round has closed. Join the next one.");
  // Receivers the vault refuses, and the relayer itself. One that the vault refuses would stop everybody in the group.
  if ([VAULT_ADDRESS.toLowerCase(), PONS.poolManager.toLowerCase(), round.feeTo].includes(e.to)) throw new Refused("The vault cannot pay this address.");
  if (!(await ask("isRoot", [e.spend.root]))) throw new Refused("UnknownRoot");
  if (await isSpent(e.spend)) throw new Refused("AlreadySpent");
  if (!(await proofOk(e.spend, { kind: "together", to: e.to, group: groupOf(round) }))) throw new Refused("BadProof");
  const held = visitor ? claim(k, visitor) : null;
  let g: Waiting;
  try {
    if (held && !(await held.place)) throw new Refused(ENOUGH);
    // Asked again after the reads above, which take a moment: from here to the push nothing can come in between.
    if (round.closes * 1000 < Date.now()) throw new Refused("This round has closed. Join the next one.");
    g = waiting.get(k) ?? { round, entries: [] };
    const same = (x: Entry) => x.spend.nullifiers.some((n) => e.spend.nullifiers.includes(n));
    if (g.entries.some(same)) throw new Refused("This note is already waiting in the round.");
    if (g.entries.length >= RULES.maxTogether) throw new Refused("This round is full. Join the next one.");
    g.entries.push({ spend: e.spend, to: e.to, held });
  } catch (x) {
    await letGo(held);
    throw x;
  }
  if (IS_LOCAL) console.info(`[srone] shared exit: ${g.entries.length} in the round that closes in ${round.closes - Math.floor(Date.now() / 1000)} s`);
  waiting.set(k, g);
  state.timer ??= setInterval(() => void sendRounds(), 5_000);
  state.timer.unref?.();
  return { waiting: g.entries.length, closes: round.closes };
}

/** Sent once, and once more at most. After that everybody in the round is better off leaving alone. */
const MAX_TRIES = 2;
const ALONE = "Nothing moved. You can withdraw alone, also with any wallet.";
async function drop(k: string, g: Waiting, why: string) {
  waiting.delete(k);
  await release(g.entries);
  dropped.unshift({ size: g.round.size, closes: g.round.closes, why });
  dropped.splice(12);
  console.info(`[srone] shared exit: round dropped. ${why}`);
}
/** These withdrawals are over. A place comes back with the last withdrawal of its visitor, unless it was used up. */
const release = async (list: Entry[]) => void (await Promise.allSettled(list.map((e) => letGo(e.held))));
/** The relayer has paid for a failure of these visitors, or may have. */
const blame = async (list: Entry[]) => {
  for (const h of new Set(list.flatMap((e) => e.held ?? []))) {
    if (h.kept) await fails.blame(h.visitor).catch(() => undefined);
    else keep(h);
  }
};
const spentOf = async (list: Entry[]) => {
  const out: Entry[] = [];
  for (const e of list) if (await isSpent(e.spend)) out.push(e);
  return out;
};

/** Sends each round that has ended with three or more withdrawals. A smaller one is dropped: its notes were never touched. */
export async function sendRounds() {
  if (state.sending) return;
  state.sending = true;
  try {
    const now = Math.floor(Date.now() / 1000);
    for (const [k, g] of waiting) {
      if (now > g.round.closes + GRACE - 15) {
        await drop(k, g, `The vault could not pay this round before its time was over. ${ALONE}`);
        continue;
      }
      if (now < g.round.closes && g.entries.length < RULES.maxTogether) continue;
      let alive: Entry[] = [];
      try {
        // Whoever left alone meanwhile is taken out. That has cost nothing.
        const gone = await spentOf([...g.entries]);
        g.entries = g.entries.filter((e) => !gone.includes(e));
        await release(gone);
        alive = [...g.entries];
        if (alive.length < RULES.minTogether) {
          if (now >= g.round.closes) await drop(k, g, `Fewer than ${RULES.minTogether} withdrawals were left in this round. ${ALONE}`);
          continue;
        }
        const { skipped } = await send(callData.together(alive, groupOf(g.round)), BigInt(g.round.fee) * BigInt(alive.length), GAS_LIMIT.group, alive.length);
        // Whoever joined while this was on its way stays for the next look at the round.
        g.entries = g.entries.filter((e) => !alive.includes(e));
        g.tries = 0;
        if (!g.entries.length) waiting.delete(k);
        // The vault passed over these, and the relayer paid their gas.
        await blame(skipped.flatMap((i) => alive[i] ?? []));
        await release(alive);
      } catch (e) {
        // A Refused carries one of our own sentences or the name of an error of the vault, nothing of a visitor.
        publicError("shared exit", e instanceof Refused ? `refused: ${e.message}` : e);
        if (e instanceof Unsure) {
          await blame(alive);
          await drop(k, g, "The transaction of this round was sent, but it is not confirmed yet. It may still count, so look at your balance and history before you withdraw again.");
          continue;
        }
        // Refused before anything was sent: that costs nothing, and the hourly limit may leave room a moment later.
        if (!(e instanceof Failed || e instanceof TakenBack)) continue;
        g.tries = (g.tries ?? 0) + 1;
        if (e instanceof Failed) await blame(await spentOf(alive).catch(() => []));
        if (g.tries >= MAX_TRIES) await drop(k, g, `The transaction of this round did not work, also on the second try. ${ALONE}`);
      }
    }
  } finally {
    state.sending = false;
  }
}
/** Orders are only exported for tests. */
export { orderOf };
