import assert from "node:assert/strict";
import { after, beforeEach, test } from "node:test";
import { decodeFunctionData, encodeFunctionResult, encodeEventTopics, keccak256, parseAbi, type Abi } from "viem";
import type { Hex } from "./zk/spend";

/* The relayer against a pretended chain: what one visitor, one network or one bad place in a round can cost it. */
const VAULT = `0x${"5e".repeat(20)}` as Hex;
const VERIFIER = `0x${"7e".repeat(20)}` as Hex;
Object.assign(process.env, { NEXT_PUBLIC_ROBINHOOD_RPC_URL: "http://127.0.0.1:1", ROBINHOOD_RPC_URL: "http://127.0.0.1:1", NEXT_PUBLIC_SRONE_LOCAL: `${VAULT},${VERIFIER},1`, SRONE_RELAYER_KEY: `0x${"11".repeat(32)}`, SRONE_TEST_ROUND: "3600" });
const WEI = 20_000_000n;
const GAS = 4_000_000n;
const VERIFY = parseAbi(["function verify(bytes proof, bytes32[] publicInputs) view returns (bool)"]);
const w32 = (n: number | bigint) => `0x${BigInt(n).toString(16).padStart(64, "0")}` as Hex;

let nonce = 0;
let onChain: "works" | "fails" = "works";
let sent = 0;
let estimateFails = false;
let skipped: number[] = [];
let spent = new Set<string>();
/** Runs when a transaction lands. */
let landing: () => void = () => undefined;
/** What the nodes keep to themselves: receipts of our transactions to the vault, or of the empty ones that replace them. */
let silent: "" | "vault" | "all" = "";
/** A transaction to the vault is taken but cannot land until something replaces it. */
let stuck = false;
let waitingTx = false;
/** The node takes the transaction, and its answer never arrives. */
let answerLost = false;
const toVault = new Set<string>();
const receipts = new Map<string, object>();
const realFetch = globalThis.fetch;
const realNow = Date.now;
let ahead = 0;
Date.now = () => realNow() + ahead;
const abi = async () => (await import("./sronevault")).VAULT_ABI as Abi;

globalThis.fetch = (async (_: string, init: { body: string }) => {
  const m = JSON.parse(init.body) as { id: number; method: string; params: never[] };
  const p = m.params as unknown as [{ to: string; data: Hex }, string];
  const ok = (result: unknown) => new Response(JSON.stringify({ jsonrpc: "2.0", id: m.id, result }));
  await new Promise((r) => setTimeout(r, 1));
  switch (m.method) {
    case "eth_getBlockByNumber":
      return ok({ number: "0x64", baseFeePerGas: `0x${WEI.toString(16)}`, timestamp: "0x64" });
    case "eth_getTransactionCount":
      return ok(`0x${(nonce + (waitingTx && (m.params[1] as unknown as string) === "pending" ? 1 : 0)).toString(16)}`);
    case "eth_getBalance":
      return ok(`0x${(10n ** 18n).toString(16)}`);
    case "eth_estimateGas":
      return estimateFails ? new Response(JSON.stringify({ jsonrpc: "2.0", id: m.id, error: { code: 3, message: "execution reverted", data: "0x12345678" } })) : ok(`0x${GAS.toString(16)}`);
    case "eth_sendRawTransaction": {
      const h = keccak256(m.params[0] as unknown as Hex);
      // Our own empty transactions are short, those to the vault carry a proof.
      const vault = (m.params[0] as unknown as string).length > 2000;
      if (!vault) {
        waitingTx = false;
        nonce++;
        receipts.set(h, { status: "0x1", gasUsed: "0x5208", effectiveGasPrice: `0x${WEI.toString(16)}`, logs: [] });
        return ok(h);
      }
      sent++;
      toVault.add(h);
      if (stuck) {
        waitingTx = true;
        return ok(h);
      }
      nonce++;
      landing();
      const logs = skipped.map((i) => ({ address: VAULT, topics: SKIPPED, data: w32(i) }));
      receipts.set(h, { status: onChain === "works" ? "0x1" : "0x0", gasUsed: `0x${GAS.toString(16)}`, effectiveGasPrice: `0x${WEI.toString(16)}`, logs });
      if (answerLost) throw new TypeError("fetch failed");
      return ok(h);
    }
    case "eth_getTransactionReceipt":
      // A quarter of the waiting time passes with every question that has no answer.
      if (silent === "all" || (silent === "vault" && toVault.has(m.params[0] as unknown as string)) || !receipts.has(m.params[0] as unknown as string)) {
        ahead += 3_000;
        return ok(null);
      }
      return ok(receipts.get(m.params[0] as unknown as string) ?? null);
    case "eth_call": {
      if (p[0].to.toLowerCase() === VERIFIER) return ok(encodeFunctionResult({ abi: VERIFY, functionName: "verify", result: true }));
      const a = await abi();
      const f = decodeFunctionData({ abi: a, data: p[0].data });
      return ok(encodeFunctionResult({ abi: a, functionName: f.functionName, result: f.functionName === "isRoot" ? true : spent.has((f.args as string[])[0]) }));
    }
  }
  return ok("0x1");
}) as typeof fetch;
let SKIPPED: Hex[] = [];
after(() => {
  globalThis.fetch = realFetch;
  Date.now = realNow;
});

const load = async () => {
  SKIPPED = encodeEventTopics({ abi: await abi(), eventName: "Skipped" }) as Hex[];
  return import("./server/relayer");
};
beforeEach(() => {
  [onChain, sent, estimateFails, skipped, spent, landing, silent, stuck, waitingTx, answerLost] = ["works", 0, false, [], new Set(), () => undefined, "", false, false, false];
});
let n = 1000;
const spendOf = () => ({ root: w32(++n), nullifiers: [w32(++n), w32(++n)] as [Hex, Hex], change: w32(++n), inner: w32(++n), proof: `0x${"00".repeat(5120)}` as Hex });
async function order() {
  const { relayStatus } = await load();
  const s = await relayStatus();
  return { kind: "withdraw", spend: spendOf(), payment: { asset: `0x${"0".repeat(40)}`, amount: (10n ** 16n).toString(), to: `0x${(++n).toString(16).padStart(40, "0")}`, fee: s.fees!.withdraw, feeTo: s.address, deadline: String(Math.floor(Date.now() / 1000) + 3000) } };
}
const settle = async (list: Promise<unknown>[]) => (await Promise.allSettled(list)).map((x) => (x.status === "fulfilled" ? "" : String((x.reason as Error).message)));
/** Ten in the morning (UTC) of the next day, so that no round crosses midnight unless a test wants it. */
const nextDay = () => void (ahead += 86_400_000 - (Date.now() % 86_400_000) + 36_000_000);

test("parallel requests of one visitor cannot pass the failure limit together", async () => {
  const { relay } = await load();
  nextDay();
  onChain = "fails";
  const bodies = await Promise.all(Array.from({ length: 12 }, order));
  const said = await settle(bodies.map((b) => relay(b, "n4:203.0.113.5")));
  assert.equal(sent, 1, "one at a time");
  assert.ok(said.filter((x) => /still on its way/.test(x)).length === 11, said[1]);
  for (let i = 0; i < 6; i++) await settle([relay(await order(), "n4:203.0.113.5")]);
  assert.equal(sent, 4);
});

test("what works, and what was never sent, is not held against anybody", async () => {
  const { relay } = await load();
  nextDay();
  for (let i = 0; i < 6; i++) assert.deepEqual(await settle([relay(await order(), "n4:203.0.113.6")]), [""]);
  estimateFails = true;
  for (let i = 0; i < 6; i++) await settle([relay(await order(), "n4:203.0.113.6")]);
  estimateFails = false;
  assert.deepEqual(await settle([relay(await order(), "n4:203.0.113.6")]), [""]);
});

test("changing the address inside one network does not help, for IPv4 and IPv6", async () => {
  const { relay } = await load();
  for (const of of [(i: number) => `n4:203.0.113.${i}`, (i: number) => `n6:2001:db8:7:${i.toString(16)}/64`]) {
    nextDay();
    sent = 0;
    onChain = "fails";
    for (let i = 1; i <= 40; i++) await settle([relay(await order(), of(i))]);
    assert.equal(sent, 20);
    onChain = "works";
    assert.deepEqual(await settle([relay(await order(), "n4:198.51.100.1")]), [""], "another network is served");
  }
});

async function round(visitors: string[]) {
  const { joinRound, relayStatus } = await load();
  const r = (await relayStatus()).rounds[1];
  const list = visitors.map((visitor) => ({ spend: spendOf(), visitor }));
  const said = await settle(list.map((x) => joinRound({ spend: x.spend, to: `0x${(++n).toString(16).padStart(40, "0")}`, size: BigInt(r.size), deadline: BigInt(r.deadline) }, x.visitor)));
  return { r, list, said, end: () => void (ahead += Math.max(0, r.closes * 1000 - Date.now()) + 1000) };
}
const [A, B, C, BAD] = ["n4:192.0.2.1", "n4:198.18.0.1", "n4:198.19.0.1", "n4:203.0.113.99"];

test("a round that fails on the chain is tried once more and then dropped, and only the bad place counts", async () => {
  const { relay, relayStatus, sendRounds } = await load();
  nextDay();
  const x = await round([A, B, C, BAD]);
  assert.deepEqual(x.said, ["", "", "", ""]);
  x.end();
  onChain = "fails";
  landing = () => void spent.add(x.list[3].spend.nullifiers[0]);
  for (let i = 0; i < 6; i++) await sendRounds();
  assert.equal(sent, 2);
  assert.match((await relayStatus()).dropped.find((d) => d.closes === x.r.closes)!.why, /withdraw alone/i);
  // Three more failures are left for the bad one, four for the honest ones.
  landing = () => undefined;
  sent = 0;
  for (let i = 0; i < 6; i++) await settle([relay(await order(), BAD)]);
  assert.equal(sent, 3);
  sent = 0;
  for (let i = 0; i < 6; i++) await settle([relay(await order(), A)]);
  assert.equal(sent, 4);
  assert.match((await round([BAD])).said[0], /failed on the chain/);
});

test("a receiver that the vault refuses cannot join and hold up the others", async () => {
  const { joinRound, relayStatus } = await load();
  nextDay();
  const { PONS } = await import("@/config/contracts");
  const r = (await relayStatus()).rounds[0];
  const join = (to: string) => joinRound({ spend: spendOf(), to: to.toLowerCase() as Hex, size: BigInt(r.size), deadline: BigInt(r.deadline) }, A);
  const said = await settle([join(PONS.poolManager), join(VAULT)]);
  assert.ok(said.every((x) => /cannot pay this address/.test(x)), said.join(" | "));
  assert.equal((await relayStatus()).rounds[0].waiting, 0);
});

test("a round that the check refuses costs nothing and is tried again until its time is over", async () => {
  const { sendRounds } = await load();
  nextDay();
  const x = await round([A, B, C]);
  x.end();
  estimateFails = true;
  for (let i = 0; i < 4; i++) await sendRounds();
  assert.equal(sent, 0);
  estimateFails = false;
  await sendRounds();
  assert.equal(sent, 1);
});

test("a place that the vault skipped pays no fee, so it counts for its visitor and in the day's costs", async () => {
  const { relay, sendRounds, spentToday } = await load();
  nextDay();
  const x = await round([A, B, C, BAD]);
  x.end();
  skipped = [3];
  await sendRounds();
  assert.equal(sent, 1);
  assert.equal(await spentToday(), 0, "three fees still covered the gas here");
  skipped = [];
  onChain = "fails";
  sent = 0;
  for (let i = 0; i < 6; i++) await settle([relay(await order(), BAD)]);
  assert.equal(sent, 3);
});

test("the daily limit is never passed, whoever fails", async () => {
  const { relay, spentToday } = await load();
  nextDay();
  process.env.SRONE_RELAYER_DAILY_ETH = "0.001";
  onChain = "fails";
  let last = "";
  for (let i = 1; i <= 40; i++) [last] = await settle([relay(await order(), `n4:10.${i}.0.1`)]);
  delete process.env.SRONE_RELAYER_DAILY_ETH;
  const wei = BigInt(await spentToday()) * 10n ** 9n;
  assert.equal(wei, BigInt(sent) * GAS * WEI);
  assert.ok(wei <= 10n ** 15n && sent >= 10, `${wei} after ${sent}`);
  assert.match(last, /limit for today.*any wallet/);
});

/* ---- places in waiting rounds and direct transactions share one count ---- */
const empty = async () => {
  const { sendRounds } = await load();
  nextDay();
  await sendRounds();
};
async function joiner() {
  const { joinRound, relayStatus } = await load();
  const rounds = (await relayStatus()).rounds;
  return { rounds, join: (i: number, visitor: string, spend = spendOf()) => joinRound({ spend, to: `0x${(++n).toString(16).padStart(40, "0")}`, size: BigInt(rounds[i].size), deadline: BigInt(rounds[i].deadline) }, visitor), end: () => void (ahead += Math.max(0, rounds[0].closes * 1000 - Date.now()) + 1000) };
}
/** How many more failures this visitor gets today. */
async function left(visitor: string) {
  const { relay } = await load();
  const [was, before] = [onChain, sent];
  onChain = "fails";
  for (let i = 0; i < 7; i++) await settle([relay(await order(), visitor)]);
  onChain = was;
  return sent - before;
}

test("places in waiting rounds count for direct transactions of the same visitor", async () => {
  await empty();
  const { join } = await joiner();
  assert.deepEqual(await settle([0, 1, 2].map((i) => join(i, BAD))), ["", "", ""]);
  assert.equal(await left(BAD), 1);
});

/** A shared store that takes a moment for every answer, as a real one does. */
async function withStore(work: (data: Map<string, number | string>) => Promise<void>) {
  const { getStore } = await import("./server/store");
  getStore();
  const S = (globalThis as unknown as { __sroneStore: { cached: unknown } }).__sroneStore;
  const data = new Map<string, number | string>();
  const slow = <T,>(f: () => T) => new Promise<T>((done) => setTimeout(() => done(f()), 5));
  S.cached = {
    get: (k: string) => slow(() => (data.has(k) ? String(data.get(k)) : null)),
    incrByEx: (k: string, by: number) => slow(() => (data.set(k, Number(data.get(k) ?? 0) + by), Number(data.get(k)))),
    setNx: (k: string, v: string) => slow(() => !data.has(k) && Boolean(data.set(k, v))),
    delIf: (k: string, v: string) => slow(() => data.get(k) === v && data.delete(k)),
  };
  try {
    await work(data);
  } finally {
    S.cached = null;
  }
}

test("joins that arrive together cannot pass the limit together", async () => {
  const { relay } = await load();
  await empty();
  await withStore(async (data) => {
    onChain = "fails";
    for (let i = 0; i < 2; i++) await settle([relay(await order(), BAD)]);
    const { join } = await joiner();
    const said = await settle([0, 1, 2].map((i) => join(i, BAD)));
    assert.equal(said.filter((x) => !x).length, 2, said.join("|"));
    assert.equal(await left(BAD), 0);
    const { sendRounds } = await load();
    nextDay();
    await sendRounds();
    const counts = [...data].filter(([k]) => /failed/.test(k)).map(([, v]) => v);
    assert.deepEqual(counts, [2, 2], "the dropped rounds gave their places back, for visitor and network");
  });
});

test("a counter that ran out in the store does not go below zero", async () => {
  await withStore(async (data) => {
    const { addTo } = await import("./faillimit");
    const { getStore } = await import("./server/store");
    assert.deepEqual(await Promise.all([addTo(getStore()!, "x", -1, 60), addTo(getStore()!, "x", -1, 60)]), [0, 0]);
    assert.equal(data.get("x"), 0);
    assert.equal(await addTo(getStore()!, "x", 3, 60), 3);
    assert.equal(await addTo(getStore()!, "x", -5, 60), 0);
    assert.equal(data.get("x"), 0);
  });
});

test("joins and direct transactions of one network block share its twenty places", async () => {
  const { relay } = await load();
  await empty();
  onChain = "fails";
  const { join } = await joiner();
  const bodies = await Promise.all(Array.from({ length: 15 }, order));
  const [joins, direct] = await Promise.all([settle(Array.from({ length: 18 }, (_, i) => join(i % 3, `n4:203.0.113.${i + 1}`))), settle(bodies.map((b, i) => relay(b, `n4:203.0.113.${i + 101}`)))]);
  const joined = joins.filter((x) => !x).length;
  assert.equal(direct.filter((x) => !x).length, 0);
  assert.ok(joined + sent <= 20, `${joined} joined, ${sent} sent`);
  for (let i = 0; i < 20; i++) await settle([relay(await order(), `n4:203.0.113.${i + 201}`)]);
  assert.equal(joined + sent, 20);
});

test("two places in one round take one place in the count", async () => {
  await empty();
  const { join } = await joiner();
  assert.deepEqual(await settle([join(0, BAD), join(0, BAD), join(0, BAD)]), ["", "", ""]);
  assert.equal(await left(BAD), 3);
});

test("a place comes back when the round works, is dropped, or the visitor has left, and when joining is refused", async () => {
  const { sendRounds } = await load();
  await empty();
  let j = await joiner();
  // Works.
  await settle([A, B, C].map((v) => j.join(0, v)));
  // Too few: dropped.
  await j.join(1, A);
  // The same note twice: refused.
  const twice = spendOf();
  assert.match((await settle([j.join(2, B, twice), j.join(2, C, twice)]))[1], /already waiting/);
  j.end();
  await sendRounds();
  assert.equal(sent, 1);
  j = await joiner();
  // Leaves alone before the round is sent.
  const own = spendOf();
  await j.join(0, A, own);
  await settle([B, C, BAD].map((v) => j.join(0, v)));
  spent.add(own.nullifiers[0]);
  j.end();
  await sendRounds();
  assert.equal(sent, 2);
  for (const v of [A, B, C]) assert.equal(await left(v), 4, v);
});

/* ---- a missing answer is not an answer ---- */
const worst = Number((((GAS * 12n) / 10n) * WEI * 2n) / 10n ** 9n) + 1;
const caught = async (work: Promise<unknown>) => (await work.then(() => null, (e) => e)) as (Error & { unsure?: boolean; hash?: string }) | null;

test("a transaction that landed but whose receipt no node returns is unsure: no claim, no refund", async () => {
  const { relay, spentToday } = await load();
  await empty();
  silent = "all";
  const e = await caught(relay(await order(), BAD));
  assert.doesNotMatch(e!.message, /nothing (moved|was sent)|again\.$/i);
  assert.match(e!.message, /not confirmed/);
  assert.equal(e!.unsure, true);
  assert.match(e!.hash!, /^0x[0-9a-f]{64}$/);
  assert.equal(await spentToday(), worst);
  silent = "";
  assert.equal(await left(BAD), 3, "the place stays taken");
});

test("a replaced transaction is only called taken back when the receipt of the replacement was found", async () => {
  const { relay, spentToday } = await load();
  await empty();
  stuck = true;
  const sure = await caught(relay(await order(), BAD));
  assert.match(sure!.message, /Nothing moved/);
  assert.ok(!sure!.unsure);
  assert.ok((await spentToday()) < worst / 10, "only the empty transaction was paid");
  waitingTx = false;
  silent = "all";
  const e = await caught(relay(await order(), BAD));
  assert.equal(e!.unsure, true);
  assert.ok((await spentToday()) >= worst);
});

test("a round whose receipt nobody has is dropped without a claim, and its places stay taken", async () => {
  const { sendRounds, relayStatus } = await load();
  await empty();
  const x = await round([A, B, C]);
  x.end();
  silent = "all";
  await sendRounds();
  const why = (await relayStatus()).dropped.find((d) => d.closes === x.r.closes)!.why;
  assert.match(why, /not confirmed/);
  assert.doesNotMatch(why, /nothing moved/i);
  await sendRounds();
  assert.equal(sent, 1, "never sent a second time");
  silent = "";
  assert.equal(await left(A), 3);
});

test("a node that takes the transaction and does not answer is not read as a refusal", async () => {
  const { relay } = await load();
  await empty();
  answerLost = true;
  assert.equal(await caught(relay(await order(), BAD)), null, "its receipt is there");
  assert.equal(sent, 1);
  silent = "all";
  const e = await caught(relay(await order(), BAD));
  assert.equal(e!.unsure, true);
});

test("when the store fails after sending, the visitor still learns the true result", async () => {
  const { relay } = await load();
  await empty();
  await withStore(async () => {
    const { getStore } = await import("./server/store");
    const store = getStore()!;
    const works = store.incrByEx;
    landing = () => void (store.incrByEx = () => Promise.reject(new Error("store away")));
    assert.equal(await caught(relay(await order(), null)), null);
    store.incrByEx = works;
  });
});

/* ---- midnight ---- */
const toMidnight = (before: number) => void (ahead += 86_400_000 - (Date.now() % 86_400_000) - before);

test("a place taken before midnight and given back after it leaves the new day alone", async () => {
  const { relay, spentToday } = await load();
  await empty();
  toMidnight(5_000);
  landing = () => void (ahead += 10_000);
  const day0 = new Date(Date.now()).toISOString().slice(0, 10);
  assert.equal(await caught(relay(await order(), BAD)), null);
  landing = () => undefined;
  assert.notEqual(new Date(Date.now()).toISOString().slice(0, 10), day0);
  assert.equal(await spentToday(), 0);
  assert.equal(await spentToday(0, `relayer:spent:${day0}`), 0);
  assert.equal(await left(BAD), 4);
});

test("a round over midnight gives its places back to the old day, for visitor and network", async () => {
  const { sendRounds } = await load();
  await empty();
  toMidnight(1_800_000);
  const x = await round(["n4:203.0.113.1", "n4:203.0.113.2", "n4:203.0.113.3"]);
  assert.deepEqual(x.said, ["", "", ""]);
  ahead += 1_900_000;
  await sendRounds();
  assert.equal(sent, 1);
  const { relay } = await load();
  onChain = "fails";
  sent = 0;
  for (let i = 0; i < 25; i++) await settle([relay(await order(), `n4:203.0.113.${i + 10}`)]);
  assert.equal(sent, 20);
});
