import assert from "node:assert/strict";
import { afterEach, beforeEach, test } from "node:test";
import { CHAIN } from "@/config/brand";
import { TooWide, saysTooWide } from "./feeds/rpc-errors";

/* Pretended nodes: the official one (serves logs), and two others whose newest block is far ahead and that serve none. */
const OFFICIAL = CHAIN.publicRpc;
const [AHEAD] = CHAIN.fallbackRpcs;
const PAST = { code: -32602, message: "block range extends beyond current head block" };
type Ask = { url: string; method: string; to: number };
let asked: Ask[] = [];
let heads: Record<string, number> = {};
let refuse: (a: Ask, nth: number) => Response | null = () => null;
const real = { fetch: globalThis.fetch, wait: globalThis.setTimeout, now: Date.now };
let clock = 1_800_000_000_000;

beforeEach(() => {
  delete process.env.ROBINHOOD_RPC_URL;
  delete process.env.NEXT_PUBLIC_ROBINHOOD_RPC_URL;
  asked = [];
  refuse = () => null;
  heads = { [OFFICIAL]: 1_000, [CHAIN.fallbackRpcs[0]]: 1_500, [CHAIN.fallbackRpcs[1]]: 1_500 };
  clock += 3_600_000; // every earlier refusal is long ago
  Date.now = () => clock;
  globalThis.setTimeout = ((f: () => void, ms?: number) => real.wait(f, (ms ?? 0) > 5_000 ? ms : 0)) as typeof setTimeout;
  globalThis.fetch = (async (url: string, init: { body: string }) => {
    const parsed = JSON.parse(init.body);
    const one = (b: { id: number; method: string; params: { toBlock?: string }[] }) => {
      const to = b.params?.[0]?.toBlock ? Number(BigInt(b.params[0].toBlock)) : 0;
      if (b.method === "eth_getLogs") return to > heads[url] ? { id: b.id, error: PAST } : { id: b.id, result: [{ upTo: to }] };
      if (b.method === "eth_getBlockByNumber") return { id: b.id, result: { number: `0x${heads[url].toString(16)}`, timestamp: "0x64" } };
      return { id: b.id, result: `0x${heads[url].toString(16)}` };
    };
    const first = Array.isArray(parsed) ? parsed[0] : parsed;
    const a = { url, method: first.method as string, to: first.params?.[0]?.toBlock ? Number(BigInt(first.params[0].toBlock)) : 0 };
    asked.push(a);
    return refuse(a, asked.length) ?? new Response(JSON.stringify(Array.isArray(parsed) ? parsed.map(one) : one(parsed)));
  }) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = real.fetch;
  globalThis.setTimeout = real.wait;
  Date.now = real.now;
});
const tooMany = () => new Response(JSON.stringify({ error: { code: 429, message: "Too Many Requests" } }), { status: 429 });
const down = () => new Response("", { status: 503 });

test("a range past the newest block is not a range that is too wide", () => {
  assert.equal(saysTooWide(PAST.message), false);
  assert.equal(saysTooWide("block range too large"), true);
});

test("one refusal sends reads elsewhere for a short time only, then the first node is asked again", async () => {
  const { rpc } = await import("./feeds/rpc");
  refuse = (a, nth) => (nth === 1 ? down() : null);
  assert.equal(await rpc("eth_blockNumber", []), "0x5dc"); // the second node answered
  asked = [];
  refuse = () => null;
  await rpc("eth_blockNumber", []);
  assert.equal(asked[0].url, AHEAD);
  clock += 31_000;
  asked = [];
  assert.equal(await rpc("eth_blockNumber", []), "0x3e8");
  assert.equal(asked[0].url, OFFICIAL);
});

test("steady use of the second node does not make the stay there longer", async () => {
  const { rpc } = await import("./feeds/rpc");
  refuse = (a, nth) => (nth === 1 ? down() : null);
  await rpc("eth_blockNumber", []);
  for (let i = 0; i < 7; i++) {
    clock += 5_000;
    await rpc("eth_blockNumber", []);
  }
  assert.equal(asked.at(-1)!.url, OFFICIAL);
});

test("newest block and logs come from one node, also right after that node refused something", async () => {
  const { rpc, onLogNode } = await import("./feeds/rpc");
  refuse = (a, nth) => (nth === 1 ? down() : null);
  await rpc("eth_blockNumber", []); // other reads are now with the node that runs ahead
  asked = [];
  refuse = () => null;
  const head = await onLogNode(async (node) => {
    const h = Number(BigInt(await rpc<string>("eth_blockNumber", [], { node })));
    await rpc("eth_getLogs", [{ fromBlock: "0x1", toBlock: `0x${h.toString(16)}` }], { node });
    return h;
  });
  assert.equal(head, 1_000);
  assert.deepEqual([...new Set(asked.map((a) => a.url))], [OFFICIAL]);
});

test("a node that lags behind its own answer for a moment is asked again, and the range is not cut up", async () => {
  const { rpc } = await import("./feeds/rpc");
  refuse = (a, nth) => {
    if (nth === 2) heads[OFFICIAL] = 1_010; // it caught up
    return null;
  };
  assert.deepEqual(await rpc("eth_getLogs", [{ fromBlock: "0x1", toBlock: "0x3f2" }], { node: OFFICIAL }), [{ upTo: 1_010 }]);
  assert.ok(asked.length === 2 && asked.every((a) => a.to === 1_010));
  heads[OFFICIAL] = 900; // and if it never does, that is an error, not an empty or smaller answer
  refuse = () => null;
  await assert.rejects(rpc("eth_getLogs", [{ fromBlock: "0x1", toBlock: "0x3f2" }], { node: OFFICIAL }), (e) => !(e instanceof TooWide));
});

test("logs survive a 429, and a lasting one is reported as busy", async () => {
  const { RpcError, rpc } = await import("./feeds/rpc");
  refuse = (a, nth) => (nth <= 2 ? tooMany() : null);
  assert.equal((await rpc<unknown[]>("eth_getLogs", [{ fromBlock: "0x1", toBlock: "0x2" }])).length, 1);
  refuse = tooMany;
  await assert.rejects(rpc("eth_getLogs", [{ fromBlock: "0x1", toBlock: "0x2" }]), (e) => e instanceof RpcError && e.status === 429 && /busy/i.test(e.message));
});

test("with an RPC of the operator that fails, the whole reading moves to the official node, heads included", async () => {
  const OWN = "https://own.example";
  process.env.ROBINHOOD_RPC_URL = OWN;
  heads[OWN] = 2_000;
  const { rpc, onLogNode } = await import("./feeds/rpc");
  refuse = (a) => (a.url === OWN && a.method === "eth_getLogs" ? new Response("", { status: 500 }) : null);
  const tops: number[] = [];
  await onLogNode(async (node) => {
    const h = Number(BigInt(await rpc<string>("eth_blockNumber", [], { node })));
    tops.push(h);
    return rpc("eth_getLogs", [{ fromBlock: "0x1", toBlock: `0x${h.toString(16)}` }], { node });
  });
  assert.deepEqual(tops, [2_000, 1_000]);
  assert.ok(asked.filter((a) => a.url === OFFICIAL).every((a) => a.to <= 1_000));
});

test("the wallet check and the token list ask for logs only up to a block their node knows", async () => {
  const { readClock } = await import("./server/market");
  const { onLogNode, rpc } = await import("./feeds/rpc");
  refuse = (a, nth) => (nth === 1 ? down() : null);
  await rpc("eth_blockNumber", []);
  const c = await onLogNode((node) => readClock(node));
  assert.equal(c.node, OFFICIAL);
  assert.ok(c.safe < 1_000 && c.head === 1_000);
});

test("many log searches at once do not all reach the node together", async () => {
  const { rpc } = await import("./feeds/rpc");
  const answer = globalThis.fetch;
  let now = 0;
  let most = 0;
  globalThis.fetch = (async (...a: Parameters<typeof fetch>) => {
    most = Math.max(most, ++now);
    await new Promise((r) => setImmediate(r));
    now--;
    return answer(...a);
  }) as typeof fetch;
  await Promise.all(Array.from({ length: 12 }, () => rpc("eth_getLogs", [{ fromBlock: "0x1", toBlock: "0x2" }])));
  assert.ok(most <= 3, String(most));
});

test("the browser takes the newest block from the node it reads the events from", async () => {
  const { readVaultEvents } = await import("./client");
  const seen: { head: number; url: string }[] = [];
  await readVaultEvents(async (get, head) => {
    seen.push({ head, url: "" });
    await get(1, head);
    return true;
  });
  assert.deepEqual(seen.map((s) => s.head), [1_000]);
  assert.deepEqual([...new Set(asked.map((a) => a.url))], [OFFICIAL]);
});
