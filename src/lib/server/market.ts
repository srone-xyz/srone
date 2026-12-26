import "server-only";
import { BRAND, CHAIN, TOKEN } from "@/config/brand";
import { ETH_USD, IS_LOCAL, PONS } from "@/config/contracts";
import { onLogNode, rpc } from "@/lib/feeds/rpc";
import { TooWide } from "@/lib/feeds/rpc-errors";
import { plainName, plainSymbol } from "@/lib/exposurerules";
import { unlessSpent, type Purse } from "@/lib/feeds/purse";
import { multicall } from "@/lib/server/multicall";
import { CURVE_ABI, ERC20_ABI, PONS_ABI, QUOTER_ABI, TOPICS, candles, curveOf, decodeCall, encodeCall, keyFrom, poolId, readCurve, readSwap, whyNot, type Candle, type Curve, type Hex, type Launch, type PoolKey, type Swap } from "@/lib/pons";

/*
 * Live data of Pons tokens, read from the chain only: launches from the two factories, trades from the Swap events of the Uniswap v4
 * PoolManager. Kept in memory. The same for every visitor.
 */
const hex = (n: number) => `0x${n.toString(16)}`;
type Log = { address: string; topics: string[]; data: string; blockNumber: string; transactionHash: string };
const call = (to: string, data: string) => ({ to, data });
const chunks = <T,>(a: T[], n: number) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, (i + 1) * n));

/** Several log requests, three at a time. A part that fails makes the whole fail, so nothing is silently missing. */
async function logs(filters: object[], node: string): Promise<Log[]> {
  const out: Log[] = [];
  for (const part of chunks(filters, 3)) for (const r of await Promise.all(part.map((f) => rpc<Log[]>("eth_getLogs", [f], { maxBytes: 24_000_000, node })))) out.push(...r);
  return out;
}

/* ---- clock: blocks to seconds, from two blocks far apart ---- */
/** `safe` is the newest block to ask logs for: several machines answer for one node, and not all have the very newest block yet. */
type Clock = { node: string; head: number; safe: number; time: number; perBlock: number; at: number };
const MARGIN = IS_LOCAL ? 0 : 20; // about two seconds
const clocks = new Map<string, Clock>();
export async function readClock(node: string, purse?: Purse): Promise<Clock> {
  const known = clocks.get(node);
  if (known && Date.now() - known.at < 4_000) return known;
  const last = await rpc<{ number: string; timestamp: string }>("eth_getBlockByNumber", ["latest", false], { node, purse });
  const head = Number(BigInt(last.number));
  const time = Number(BigInt(last.timestamp));
  let perBlock = known?.perBlock;
  if (!perBlock) {
    const back = Math.min(head, 100_000);
    const old = await rpc<{ timestamp: string }>("eth_getBlockByNumber", [hex(head - back), false], { node, purse });
    perBlock = back ? (time - Number(BigInt(old.timestamp))) / back : 0.12;
  }
  const c = { node, head, safe: Math.max(0, head - MARGIN), time, perBlock, at: Date.now() };
  clocks.set(node, c);
  return c;
}
export const timeOf = (c: Clock) => (block: number) => Math.round(c.time - (c.head - block) * c.perBlock);

/* ---- price of ETH, for dollar values on screen ---- */
let eth: { at: number; usd: number | null } = { at: 0, usd: null };
export async function ethUsd(): Promise<number | null> {
  if (Date.now() - eth.at < 60_000) return eth.usd;
  const r = await rpc<string>("eth_call", [{ to: ETH_USD, data: "0xfeaf968c" }, "latest"]).catch(() => null);
  const w = r?.slice(2).match(/.{64}/g);
  const usd = w && w.length >= 5 ? Number(BigInt(`0x${w[1]}`)) / 1e8 : null;
  eth = { at: Date.now(), usd: usd && usd > 0 ? usd : null };
  return eth.usd;
}

/* ---- launches: pool id to token ---- */
// A local fork passes every old block on to the real chain, one at a time, so it gets a short history.
const SPAN = IS_LOCAL ? 300_000 : 5_000_000;
const HISTORY = IS_LOCAL ? 0 : 20_000_000;
/** The hook that instant launches use now. A token with another one is still found when its address is entered. */
const INSTANT_HOOK: Hex = "0xb496109611aafb4f4b3792fff19f7bc80e5d65cc";
/** On globalThis, so that the start-up read and the routes share one copy instead of asking the chain twice. */
type State = { byPool: Map<string, string>; from: number; to: number; older: Promise<void> | null; facts: Map<string, { at: number; f: TokenFacts }>; market: Market | null; running: Promise<Market> | null };
const g = globalThis as typeof globalThis & { __sroneMarket?: State };
const state: State = (g.__sroneMarket ??= { byPool: new Map(), from: 0, to: 0, older: null, facts: new Map(), market: null, running: null });
const { byPool, facts } = state;
async function addLaunches(from: number, to: number, node: string) {
  const filters: object[] = [];
  for (let b = from; b <= to; b += SPAN)
    for (const [address, topic] of [[PONS.instantFactory, TOPICS.instantLaunch], [PONS.curveFactory, TOPICS.curveLaunch]]) filters.push({ address, topics: [topic], fromBlock: hex(b), toBlock: hex(Math.min(to, b + SPAN - 1)) });
  for (const l of await logs(filters, node)) {
    const token = `0x${l.topics[1].slice(-40)}` as Hex;
    const hooks = l.address.toLowerCase() === PONS.instantFactory ? INSTANT_HOOK : PONS.curveHook;
    byPool.set(poolId({ currency0: "0x0000000000000000000000000000000000000000", currency1: token, fee: 0, tickSpacing: 200, hooks }), token);
  }
}
/** The newest week first, so that the first visitor does not wait; older launches follow by themselves. */
async function readLaunches(head: number, node: string) {
  if (!state.to) {
    const from = Math.max(0, head - SPAN + 1);
    await addLaunches(from, head, node);
    [state.from, state.to] = [from, head];
  } else if (state.to < head) {
    await addLaunches(state.to + 1, head, node);
    state.to = head;
  }
  const oldest = Math.max(0, state.to - HISTORY);
  if (!state.older && state.from > oldest) {
    const from = Math.max(oldest, state.from - SPAN);
    state.older = addLaunches(from, state.from - 1, node)
      .then(() => void (state.from = from))
      .catch(() => undefined)
      .finally(() => (state.older = null));
  }
}

/* ---- facts about one token ---- */
export type TokenFacts = { address: string; /** A Pons factory made it, so its code is the plain token of Pons. */ launched: boolean; symbol: string; name: string; supply: number; key: PoolKey | null; /** Where it trades before it has a pool. */ onCurve: { address: Hex; goal: bigint } | null; refused: string | null; creatorTaxBps: number };
type Launches = { onCurve: Launch; instant: Launch; hook: string | null };
/** Asks the two factories, and nobody else: in one shared call a hostile token could use up the gas of the others or fail all of them. */
async function launchesOf(tokens: string[], purse?: Purse, out = new Map<string, Launches>()): Promise<Map<string, Launches>> {
  for (const part of chunks(tokens, 60)) {
    const r = await multicall(part.flatMap((t) => [call(PONS.curveFactory, encodeCall(PONS_ABI, "getLaunchedToken", [t])), call(PONS.instantFactory, encodeCall(PONS_ABI, "getLaunchedToken", [t])), call(PONS.instantFactory, encodeCall(PONS_ABI, "hookOf", [t]))]), purse);
    part.forEach((t, i) => {
      const onCurve = decodeCall<Launch>(PONS_ABI, "getLaunchedToken", r[i * 3]);
      const instant = decodeCall<Launch>(PONS_ABI, "getLaunchedToken", r[i * 3 + 1]);
      // No answer from a factory is not the same as "not launched".
      if (!onCurve || !instant) throw new Error("A Pons factory did not answer.");
      out.set(t, { onCurve, instant, hook: decodeCall<string>(PONS_ABI, "hookOf", r[i * 3 + 2]) });
    });
  }
  return out;
}
const madeByPons = new Set<string>();
/**
 * Whether a Pons factory launched each of these tokens. The code of those is known, so their events can be believed. A token that is missing
 * in the answer could not be asked about, because the purse was empty: that is not a "no". A failed read throws.
 */
export async function launchedAmong(tokens: string[], purse: Purse): Promise<Map<string, boolean>> {
  const known = (t: string) => madeByPons.has(t) || facts.get(t)?.f.launched === true;
  const answers = new Map(tokens.filter(known).map((t) => [t, true]));
  const open = tokens.filter((t) => !known(t));
  const found = new Map<string, Launches>();
  if (open.length) await launchesOf(open, purse, found).catch(unlessSpent(undefined));
  for (const [t, l] of found) {
    const made = l.onCurve.exists || l.instant.exists;
    if (made) madeByPons.add(t);
    answers.set(t, made);
  }
  return answers;
}
async function readFacts(tokens: string[]): Promise<Map<string, TokenFacts>> {
  // A graduated token stays what it is; one that is refused may graduate later.
  const need = tokens.filter((t) => {
    const f = facts.get(t);
    return !f || (!f.f.key && Date.now() - f.at > 30_000);
  });
  const launches = need.length ? await launchesOf(need) : new Map<string, Launches>();
  if (facts.size > 5_000) facts.clear();
  const put = (t: string, f: TokenFacts) => facts.set(t, { at: Date.now(), f });
  // Only a token whose code came from Pons is asked for its name. Any other one goes by its address.
  const good = need.filter((t) => launches.get(t)!.onCurve.exists || launches.get(t)!.instant.exists);
  for (const t of need) if (!good.includes(t)) put(t, { address: t, launched: false, symbol: plainSymbol(null, t), name: "Not a Pons token", supply: 0, key: null, onCurve: null, refused: whyNot(null), creatorTaxBps: 0 });
  for (const part of chunks(good, 40)) {
    const r = await multicall(part.flatMap((t) => [call(t, encodeCall(ERC20_ABI, "symbol")), call(t, encodeCall(ERC20_ABI, "name")), call(t, encodeCall(ERC20_ABI, "totalSupply")), call(t, encodeCall(ERC20_ABI, "decimals"))]));
    part.forEach((t, i) => {
      const [symbol, name] = r.slice(i * 4, i * 4 + 2);
      const [supply, decimals] = [decodeCall<bigint>(ERC20_ABI, "totalSupply", r[i * 4 + 2]), decodeCall<number>(ERC20_ABI, "decimals", r[i * 4 + 3])];
      facts.delete(t);
      // Not answered is not zero, and not 18: the token stays unknown and is asked again.
      if (supply === null || decimals === null) return;
      const { onCurve, instant, hook } = launches.get(t)!;
      const launch = onCurve.exists ? onCurve : instant;
      // Every amount on this site counts in 18 decimals. Pons makes no other tokens today.
      const fits = Number(decimals) === 18;
      const key = fits ? keyFrom(t, launch, onCurve.exists ? PONS.curveHook : hook) : null;
      put(t, { address: t, launched: true, symbol: plainSymbol(decodeCall<string>(ERC20_ABI, "symbol", symbol), t), name: plainName(decodeCall<string>(ERC20_ABI, "name", name)), supply: Number(supply) / 10 ** Number(decimals), key, onCurve: fits && onCurve.exists ? curveOf(onCurve) : null, refused: key ? null : fits ? whyNot(launch) : "This token does not count in 18 decimals, so it cannot be shown or traded here.", creatorTaxBps: Number(launch.creatorTaxBps) });
    });
  }
  return new Map(tokens.flatMap((t) => (facts.has(t) ? [[t, facts.get(t)!.f] as const] : [])));
}
export async function tokenFacts(token: string): Promise<TokenFacts | null> {
  const t = token.toLowerCase();
  const f = (await readFacts([t])).get(t);
  if (!f) throw new Error("The token did not answer.");
  return f;
}

/* ---- the list of tokens that trade right now ---- */
const WINDOW = IS_LOCAL ? 1_500 : 9_000; // about a quarter of an hour
const SHOWN = 24;
export type Row = { address: string; symbol: string; name: string; price: number; change: number; volume: number; trades: number; cap: number; lastTx: string };
export type Market = { at: number; block: number; minutes: number; ethUsd: number | null; /** The token of this project has a pool, so the terminal can open with it. */ own: boolean; rows: Row[]; feed: { tx: string; symbol: string; address: string; buy: boolean; eth: number; time: number }[] };

const readMarket = () => onLogNode(marketFrom);
async function marketFrom(node: string): Promise<Market> {
  const c = await readClock(node);
  await readLaunches(c.safe, node);
  const swaps = await rpc<Log[]>("eth_getLogs", [{ address: PONS.poolManager, topics: [TOPICS.swap], fromBlock: hex(Math.max(0, c.safe - WINDOW)), toBlock: hex(c.safe) }], { maxBytes: 12_000_000, node });
  const per = new Map<string, Swap[]>();
  for (const l of swaps) {
    const token = byPool.get(l.topics[1]);
    const s = token ? readSwap(l) : null;
    if (token && s) per.set(token, [...(per.get(token) ?? []), s]);
  }
  const volume = (s: Swap[]) => s.reduce((n, x) => n + x.eth, 0);
  const top = [...per].sort((a, b) => volume(b[1]) - volume(a[1])).slice(0, SHOWN);
  const known = await readFacts(top.map(([t]) => t));
  const time = timeOf(c);
  const rows = top.flatMap(([t, s]): Row[] => {
    const f = known.get(t);
    if (!f?.key) return [];
    const last = s[s.length - 1];
    return [{ address: t, symbol: f.symbol, name: f.name, price: last.price, change: last.price / s[0].price - 1, volume: volume(s), trades: s.length, cap: last.price * f.supply, lastTx: last.tx }];
  });
  const own = TOKEN.isLive ? await tokenFacts(BRAND.ca).then((f) => f?.key != null, () => false) : false;
  const shown = new Map(rows.map((r) => [r.address, r.symbol]));
  const feed = [...per].flatMap(([t, s]) => (shown.has(t) ? s.map((x) => ({ tx: x.tx, symbol: shown.get(t)!, address: t, buy: x.buy, eth: x.eth, time: time(x.block), block: x.block })) : [])).sort((a, b) => b.block - a.block).slice(0, 30).map(({ block: _, ...x }) => x);
  return { at: Date.now(), block: c.safe, minutes: Math.round((WINDOW * c.perBlock) / 60), ethUsd: await ethUsd(), own, rows, feed };
}

/** Old data for at most five minutes when the chain does not answer; the page shows its age. */
export async function getMarket(): Promise<Market> {
  const now = state.market;
  if (now && Date.now() - now.at < 12_000) return now;
  state.running ??= readMarket()
    .then((m) => (state.market = m))
    .finally(() => (state.running = null));
  if (now && Date.now() - now.at < 300_000) {
    state.running.catch(() => undefined);
    return now;
  }
  return state.running;
}

/* ---- one token with its chart ---- */
/** Blocks and candle length per range. */
export const RANGES = { "1h": [30_600, 60], "6h": [183_600, 300], "1d": [734_000, 1200] } as const;
export type Range = keyof typeof RANGES;
export type TokenView = { token: Omit<TokenFacts, "key" | "onCurve">; pool: string | null; /** Set while the token still trades on its bonding curve. */ curve: Curve | null; price: number | null; candles: Candle[]; trades: (Swap & { time: number })[]; cut: boolean; ethUsd: number | null; at: number };
const views = new Map<string, { at: number; v: Promise<TokenView> }>();

export function tokenView(address: string, range: Range): Promise<TokenView | null> {
  const id = `${address.toLowerCase()}/${range}`;
  const hit = views.get(id);
  if (hit && Date.now() - hit.at < 8_000) return hit.v;
  if (views.size > 200) views.clear();
  const v = readView(address.toLowerCase(), range);
  views.set(id, { at: Date.now(), v: v as Promise<TokenView> });
  v.catch(() => views.delete(id));
  return v;
}

/** The curve was made by the Pons factory, so its code is known and it may share a call. */
async function curveNow({ address, goal }: { address: Hex; goal: bigint }) {
  const r = await multicall(["realQuoteReserve", "getReserves", "readyToGraduate"].map((fn) => call(address, encodeCall(CURVE_ABI, fn))));
  return readCurve(goal, decodeCall<bigint>(CURVE_ABI, "realQuoteReserve", r[0]), decodeCall<readonly [bigint, bigint]>(CURVE_ABI, "getReserves", r[1]), decodeCall<boolean>(CURVE_ABI, "readyToGraduate", r[2]));
}
const readView = (address: string, range: Range) => onLogNode((node) => viewFrom(address, range, node));
async function viewFrom(address: string, range: Range, node: string): Promise<TokenView | null> {
  const f = await tokenFacts(address);
  if (!f) return null;
  const { key, onCurve, ...token } = f;
  if (!key) {
    const c = onCurve ? await curveNow(onCurve) : null;
    return { token, pool: null, curve: c?.curve ?? null, price: c?.price ?? null, candles: [], trades: [], cut: false, ethUsd: await ethUsd(), at: Date.now() };
  }
  const c = await readClock(node);
  const [blocks, step] = RANGES[range];
  const id = poolId(key);
  const ask = (from: number, to: number) => rpc<Log[]>("eth_getLogs", [{ address: PONS.poolManager, topics: [TOPICS.swap, id], fromBlock: hex(Math.max(0, from)), toBlock: hex(to) }], { maxBytes: 12_000_000, node });
  // A very busy pool does not fit in one answer. Then a shorter time is shown, and the page says so.
  let list: Log[] | null = null;
  let cut = false;
  for (let b: number = blocks; b >= 2_000 && !list; b = Math.floor(b / 4)) {
    list = await ask(c.safe - b, c.safe).catch((e) => {
      if (!(e instanceof TooWide) || b / 4 < 2_000) throw e;
      return null;
    });
    if (!list) cut = true;
  }
  const time = timeOf(c);
  const swaps = (list ?? []).flatMap((l) => readSwap(l) ?? []);
  let price = swaps.at(-1)?.price ?? null;
  if (price === null) {
    const q = await quote(key, true, 10n ** 15n).catch(() => null);
    if (q) price = 0.001 / (Number(q) / 1e18);
  }
  return { token, pool: id, curve: null, price, candles: candles(swaps, time, step).slice(-160), trades: swaps.slice(-20).reverse().map((s) => ({ ...s, time: time(s.block) })), cut, ethUsd: await ethUsd(), at: Date.now() };
}

/** What the pool pays right now for `amount`, fees and hook included. Asked from Uniswap's own quoter. */
export async function quote(key: PoolKey, buy: boolean, amount: bigint): Promise<bigint | null> {
  const data = encodeCall(QUOTER_ABI, "quoteExactInputSingle", [{ poolKey: key, zeroForOne: buy, exactAmount: amount, hookData: "0x" }]);
  const r = decodeCall<readonly [bigint, bigint]>(QUOTER_ABI, "quoteExactInputSingle", await rpc<string>("eth_call", [{ to: PONS.quoter, data }, "latest"]));
  return r ? r[0] : null;
}
export const chainId = CHAIN.id;
