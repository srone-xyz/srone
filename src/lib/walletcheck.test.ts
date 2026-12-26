import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { decodeFunctionData, encodeAbiParameters, encodeFunctionResult, parseAbi } from "viem";
import { PONS } from "@/config/contracts";
import { ERC20_ABI, PONS_ABI, TOPICS, encodeCall, word } from "./pons";

/* The wallet check against a pretended chain in which strangers write what they like into the history of a wallet. */
const at = (n: number) => `0x${n.toString(16).padStart(40, "0")}` as `0x${string}`;
const [ME, STRANGER, TOKEN, SPAM, HOSTILE] = [0xa1, 0xb2, 0xc3, 0xd4, 0xe5].map(at);
const MULTI = "0xca11bde05977b3631167028862be2a173976ca11";
const MULTI_ABI = parseAbi(["function aggregate3((address target, bool allowFailure, bytes callData)[] calls) payable returns ((bool success, bytes returnData)[])"]);
const HEAD = 10_000_000;
const n32 = (n: number | bigint) => `0x${BigInt(n).toString(16).padStart(64, "0")}`;
const hash = (n: number) => n32(n);
type L = { address: string; topics: string[]; data: string; blockNumber: string; transactionHash: string; logIndex: string; blockTimestamp: string };
type T = { from: string; value: string; logs: L[] };
let logs: L[] = [];
let txs = new Map<string, T>();
let targets: string[] = [];
let factoriesSilent = false;
let nextTx = 1;
const SILENT = at(0x51);
/** What the honest token answers, and whether its supply can be read. */
let units = 18;
let supplyFails = false;
let requests = 0;
/** Tokens that answer with far too much, beside HOSTILE. */
const loud = new Set<string>();
/** This method never answers. */
let hangs = "";
/** Answers a request with "too many requests" instead. */
let busyWhen: (url: string, method: string, body: string) => boolean = () => false;
const real = { fetch: globalThis.fetch, wait: globalThis.setTimeout, now: Date.now };
let clock = 1_900_000_000_000;

const move = (token: string, from: string, to: string, amount: number, tx: string, block: number, i = 0): L => ({ address: token, topics: [TOPICS.transfer, word(from), word(to)], data: n32(amount), blockNumber: `0x${block.toString(16)}`, transactionHash: tx, logIndex: `0x${i.toString(16)}`, blockTimestamp: "0x64" });
function add(from: string, block: number, make: (tx: string) => L[], value = 0) {
  const h = hash(nextTx++);
  const list = make(h);
  txs.set(h, { from, value: `0x${value.toString(16)}`, logs: list });
  logs.push(...list.filter((l) => l.topics[1] === word(ME) || l.topics[2] === word(ME)));
  return h;
}
const swap = (h: string, block: number): L => ({ ...move(PONS.poolManager, ME, ME, 0, h, block, 9), topics: [TOPICS.swap, n32(1), n32(2)] });
const buy = (block: number) => add(ME, block, (h) => [swap(h, block), move(TOKEN, PONS.poolManager, ME, 5, h, block, 10)], 7);

const launch = (token: string, exists: boolean) => encodeFunctionResult({ abi: PONS_ABI, functionName: "getLaunchedToken", result: { token, curve: at(0), deployer: at(0), creatorFeeRecipient: at(0), pairToken: at(0), graduationThreshold: 0n, poolFee: 0, tickSpacing: 200, creatorTaxBps: 0, buybackEnabled: false, phase: exists ? 2 : 0, sweptQuote: 0n, sweptTokens: 0n, sweptAt: 0n, exists } as never });
function call(to: string, data: string): string | { error: object } {
  if (to === MULTI) {
    const { args } = decodeFunctionData({ abi: MULTI_ABI, data: data as `0x${string}` });
    const calls = (args as unknown as { target: string; callData: string }[][])[0];
    targets.push(...calls.map((c) => c.target.toLowerCase()));
    if (calls.some((c) => c.target.toLowerCase() === HOSTILE)) return { error: { code: -32000, message: "out of gas" } };
    return encodeFunctionResult({
      abi: MULTI_ABI,
      functionName: "aggregate3",
      result: calls.map((c) => {
        const r = call(c.target.toLowerCase(), c.callData);
        return { success: typeof r === "string" && r !== "0x", returnData: (typeof r === "string" ? r : "0x") as `0x${string}` };
      }),
    });
  }
  if (to === PONS.curveFactory || to === PONS.instantFactory) {
    if (factoriesSilent) return "0x";
    if (data.startsWith(encodeCall(PONS_ABI, "hookOf", [ME]).slice(0, 10))) return n32(1);
    return launch(`0x${data.slice(-40)}`, to === PONS.instantFactory && data.slice(-40) === TOKEN.slice(2));
  }
  if (to === HOSTILE || loud.has(to)) return `0x${"ff".repeat(4_500_000)}`;
  const f = data.slice(0, 10);
  if (f === encodeCall(ERC20_ABI, "decimals")) return to === SILENT ? "0x" : n32(to === TOKEN ? units : 6);
  if (f === encodeCall(ERC20_ABI, "totalSupply")) return supplyFails ? "0x" : n32(1000n * 10n ** 18n);
  return encodeAbiParameters([{ type: "string" }], [to === TOKEN ? "GOOD" : "claim at x.example"]);
}
const answer = (m: { id: number; method: string; params: never[] }): object => {
  const p = m.params as unknown[];
  const ok = (result: unknown) => ({ jsonrpc: "2.0", id: m.id, result });
  if (m.method === "eth_getBlockByNumber") return ok({ number: `0x${HEAD.toString(16)}`, timestamp: `0x${Math.floor(clock / 1000).toString(16)}` });
  if (m.method === "eth_getTransactionByHash" || m.method === "eth_getTransactionReceipt") return ok(txs.get(p[0] as string) ?? null);
  if (m.method === "eth_getLogs") {
    const f = p[0] as { topics: (string | null)[]; fromBlock: string; toBlock: string };
    const list = logs.filter((l) => Number(l.blockNumber) >= Number(f.fromBlock) && Number(l.blockNumber) <= Number(f.toBlock) && f.topics.every((t, i) => t === null || l.topics[i] === t));
    return list.length > 10_000 ? { id: m.id, error: { code: -32000, message: "logs matched by query exceeds limit of 10000" } } : ok(list);
  }
  if (m.method === "eth_call") {
    const c = p[0] as { to: string; data: string };
    const r = call(c.to.toLowerCase(), c.data);
    return typeof r === "string" ? ok(r) : { id: m.id, ...r };
  }
  return ok("0x1");
};
beforeEach(() => {
  requests = 0;
  loud.clear();
  busyWhen = () => false;
  hangs = "";
  delete process.env.ROBINHOOD_RPC_URL;
  delete process.env.NEXT_PUBLIC_ROBINHOOD_RPC_URL;
  [logs, txs, targets, factoriesSilent, nextTx, units, supplyFails] = [[], new Map(), [], false, 1, 18, false];
  clock += 3_600_000;
  Date.now = () => clock;
  globalThis.setTimeout = ((f: () => void, ms?: number) => real.wait(f, (ms ?? 0) > 5_000 ? ms : 0)) as typeof setTimeout;
  globalThis.fetch = (async (url: string, init: { body: string; signal: AbortSignal }) => {
    requests++;
    const b = JSON.parse(init.body);
    if (hangs && b.method === hangs) return new Promise((_, no) => init.signal.addEventListener("abort", () => no(new Error("aborted"))));
    if (busyWhen(url, Array.isArray(b) ? b[0].method : b.method, url + init.body)) return new Response(JSON.stringify({ jsonrpc: "2.0", error: { code: 429, message: "Too Many Requests" } }));
    return new Response(JSON.stringify(Array.isArray(b) ? b.map(answer) : answer(b)));
  }) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = real.fetch;
  globalThis.setTimeout = real.wait;
  Date.now = real.now;
});
const check = async () => (await import("./server/exposure")).exposure(ME, 0, null);
const B = HEAD - 50_000;

test("5,000 movements by strangers around ten trades: all ten appear", async () => {
  for (let i = 0; i < 5_000; i++) {
    if (i % 500 === 250) buy(B + i);
    add(STRANGER, B + i, (h) => [i % 2 ? move(SPAM, ME, STRANGER, 3, h, B + i) : move(SPAM, STRANGER, ME, 3, h, B + i)]);
  }
  const e = await check();
  assert.equal(e.trades.length, 10);
  assert.equal(e.moves.length, 10);
  assert.equal(e.apartTotal, 5_000);
  assert.ok(e.apart.length <= 100);
  assert.equal(e.cut, false, "nothing of its own is missing");
});

test("a real token taken by an allowed contract is not pushed out by strangers", async () => {
  add(STRANGER, B, (h) => [move(TOKEN, ME, STRANGER, 5, h, B)]);
  for (let i = 1; i <= 400; i++) add(STRANGER, B + i, (h) => [move(SPAM, ME, STRANGER, 3, h, B + i)]);
  const e = await check();
  assert.equal(e.moves.length, 1);
  assert.equal(e.moves[0].signed, false);
  assert.equal(e.apartTotal, 400);
});

test("more spam than one answer holds: the time is searched in pieces and the trades are still there", async () => {
  for (let i = 0; i < 24_000; i++) {
    if (i % 8_000 === 100) buy(B + i);
    const block = B + i;
    logs.push(move(SPAM, STRANGER, ME, 3, hash(1), block, i));
  }
  txs.set(hash(1), txs.get(hash(1)) ?? { from: STRANGER, value: "0x0", logs: [] });
  const shared = hash(999_999);
  txs.set(shared, { from: STRANGER, value: "0x0", logs: [] });
  logs = logs.map((l) => (l.address === SPAM ? { ...l, transactionHash: shared } : l));
  assert.equal((await check()).trades.length, 3);
});

test("one oversized transaction is left out and named, and the others stay", async () => {
  buy(B);
  add(ME, B + 1, (h) => Array.from({ length: 700 }, (_, i) => move(SPAM, ME, STRANGER, 1, h, B + 1, i)));
  buy(B + 2);
  const e = await check();
  assert.equal(e.trades.length, 2);
  assert.deepEqual([e.left.big, e.cut], [1, true]);
});

test("a hostile token cannot break the check, and is never asked together with others", async () => {
  buy(B);
  add(STRANGER, B + 1, (h) => [move(HOSTILE, ME, STRANGER, 3, h, B + 1)]);
  const e = await check();
  assert.equal(e.trades[0].symbol, "GOOD");
  assert.ok(!targets.includes(HOSTILE) && !targets.includes(SPAM));
  assert.match(e.apart[0].symbol, /^0x/);
});

test("a factory that does not answer is an error to retry, not 'not launched'", async () => {
  add(STRANGER, B + 1, (h) => [move(at(0xf9), ME, STRANGER, 3, h, B + 1)]);
  factoriesSilent = true;
  await assert.rejects(check());
});

test("a token that Pons did not launch gets its address as its name in the terminal", async () => {
  const { tokenFacts } = await import("./server/market");
  const f = (await tokenFacts(HOSTILE))!;
  assert.ok(!f.launched && f.symbol.startsWith("0x") && !targets.includes(HOSTILE));
});

test("a token with a huge answer does not change the amounts of others", async () => {
  units = 0;
  buy(B);
  const others = Array.from({ length: 8 }, (_, i) => at(0x900 + i));
  others.forEach((t, i) => add(STRANGER, B + 1 + i, (h) => [move(t, STRANGER, ME, 5_000_000, h, B + 1 + i)]));
  add(STRANGER, B + 20, (h) => [move(HOSTILE, STRANGER, ME, 3, h, B + 20)]);
  const e = await check();
  assert.deepEqual([e.trades[0].amount, e.trades[0].symbol], ["5", "GOOD"]);
  assert.deepEqual(e.apart.map((x) => x.amount), [null, ...others.map(() => "5")]);
});

test("a token whose decimals are unknown shows no amount at all", async () => {
  add(ME, B, (h) => [move(SILENT, ME, STRANGER, 5, h, B)]);
  assert.equal((await check()).moves[0].amount, null);
});

test("the terminal trades only tokens that say 18 decimals, and never shows a supply it could not read", async () => {
  const { tokenFacts } = await import("./server/market");
  units = 6;
  const f = (await tokenFacts(TOKEN))!;
  assert.ok(f.key === null && /decimals/.test(f.refused!));
  units = 18;
  supplyFails = true;
  clock += 60_000;
  await assert.rejects(tokenFacts(TOKEN));
  supplyFails = false;
  assert.equal((await tokenFacts(TOKEN))!.supply, 1000);
});

const many = (n: number, from: string) => {
  const list = Array.from({ length: n }, (_, i) => at(0x10_000 + i));
  for (let i = 0; i < n; i += 10) add(from, B + i, (h) => list.slice(i, i + 10).map((t, k) => move(t, from === ME ? ME : STRANGER, from === ME ? STRANGER : ME, 5_000_000, h, B + i, k)));
  return list;
};
test("a thousand tokens of its own cost a bounded number of requests, and only the newest 80 get names", async () => {
  many(1_000, ME);
  const e = await check();
  assert.equal(e.moves.length, 1_000);
  assert.equal(e.moves.filter((m) => m.amount === "5").length, 80);
  assert.ok(e.moves.slice(0, 80).every((m) => m.amount === "5"), "the newest ones");
  assert.ok(e.moves.slice(80).every((m) => m.amount === null && m.symbol.startsWith("0x")));
  assert.ok(requests <= 30, `${requests} requests`);
});

test("when every token misbehaves the check stops at its budget and says that it is partial", async () => {
  many(1_000, ME).forEach((t) => loud.add(t));
  for (let i = 0; i < 100; i++) {
    loud.add(at(0x90_000 + i));
    add(STRANGER, B + 5_000 + i, (h) => [move(at(0x90_000 + i), STRANGER, ME, 1, h, B + 5_000 + i)]);
  }
  const e = await check();
  assert.ok(requests <= 120, `${requests} requests`);
  assert.deepEqual([e.partial, e.cut, e.moves.length], [true, true, 1_000]);
});

test("repetitions and other nodes count against the same budget", async () => {
  process.env.ROBINHOOD_RPC_URL = "https://own.example";
  const list = many(4_000, ME); // 400 transactions, and strangers with many more
  for (let i = 0; i < 6_000; i++) add(STRANGER, B + 9_000 + i, (h) => [move(list[0], STRANGER, ME, 1, h, B + 9_000 + i)]);
  const tried = new Map<string, number>();
  busyWhen = (_, method, body) => {
    const n = (tried.get(body) ?? 0) + 1;
    tried.set(body, n);
    return method !== "eth_getBlockByNumber" && n < 3; // every request is refused twice, then answered
  };
  await check().catch(() => undefined);
  assert.ok(requests <= 120, `${requests} requests`);
});

test("one deadline: an attempt gets no more than the time that is left", async () => {
  buy(B);
  busyWhen = (_, method) => {
    if (method === "eth_getBlockByNumber") clock += 19_900; // two of them, and nearly all of the time is gone
    return false;
  };
  clock += 86_400_000;
  hangs = "eth_getLogs";
  const from = real.now();
  await check().catch(() => undefined);
  assert.ok(real.now() - from < 2_000, `${real.now() - from} ms`);
  assert.ok(requests <= 10, `${requests} requests`);
});

test("spent budget is not a 'no': an unanswered factory question marks the movement as not verified", async () => {
  add(STRANGER, B, (h) => [move(at(0x777), ME, STRANGER, 5, h, B)]);
  add(STRANGER, B + 1, (h) => [move(SPAM, STRANGER, ME, 5, h, B + 1)]);
  busyWhen = (_, method) => {
    if (method === "eth_getTransactionByHash") clock += 60_000; // the time is over before the factories are asked
    return false;
  };
  const e = await check();
  assert.equal(e.moves.length, 0);
  assert.equal(e.apartTotal, 1, "the incoming one needs no factory");
  assert.equal(e.unverifiedTotal, 1);
  assert.deepEqual([e.partial, e.cut], [true, true]);
});

test("tokens beyond the number that is looked up are not verified, not foreign", async () => {
  many(400, STRANGER); // incoming, no question needed
  const out = Array.from({ length: 400 }, (_, i) => at(0x70_000 + i));
  out.forEach((t, i) => add(STRANGER, B + 2_000 + i, (h) => [move(t, ME, STRANGER, 1, h, B + 2_000 + i)]));
  const e = await check();
  assert.deepEqual([e.apartTotal, e.unverifiedTotal], [700, 100]);
});
