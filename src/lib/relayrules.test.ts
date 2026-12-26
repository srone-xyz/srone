import assert from "node:assert/strict";
import { test } from "node:test";
import { decodeFunctionData } from "viem";
import { RULES } from "@/config/contracts";
import { GAS_LIMIT, GRACE, feeFor, readJoin, readSpend, readWish, roundEnd } from "./relayrules";
import { VAULT_ABI, callData } from "./sronevault";
import { P, hex32 } from "./zk/field";

const w = (n: number) => hex32(BigInt(n));
const RELAYER = `0x${"aa".repeat(20)}`;
const OTHER = `0x${"bb".repeat(20)}`;
const ZERO = `0x${"00".repeat(20)}`;
const spend = { root: w(1), nullifiers: [w(2), w(3)], change: w(4), inner: w(5), proof: `0x${"11".repeat(9024)}` };
const now = 1_800_000_000;
const trade = { token: OTHER, amount: "1000", minOut: "5", fee: "10", feeTo: RELAYER, deadline: String(now + 1200) };
const payment = { asset: ZERO, amount: "1000", to: OTHER, fee: "10", feeTo: RELAYER, deadline: String(now + 1200) };
const ask = (b: unknown) => readWish(b, { relayer: RELAYER, now });
const no = (b: unknown) => "error" in ask(b);

test("a finished trade and a finished withdrawal pass", () => {
  for (const kind of ["buy", "sell"]) assert.ok(!no({ kind, spend, trade }), kind);
  assert.ok(!no({ kind: "withdraw", spend, payment }));
});

test("the relayer never works for free, for another relayer, or for longer than two hours", () => {
  assert.ok(no({ kind: "buy", spend, trade: { ...trade, feeTo: OTHER } }));
  assert.ok(no({ kind: "buy", spend, trade: { ...trade, fee: (RULES.maxFee + 1n).toString() } }));
  assert.ok(no({ kind: "buy", spend, trade: { ...trade, deadline: String(now + 7201) } }));
  assert.ok(no({ kind: "buy", spend, trade: { ...trade, deadline: String(now) } }));
  assert.ok(no({ kind: "withdraw", spend, payment: { ...payment, asset: OTHER } }), "tokens carry no fee");
});

test("no other action, target, sender or raw data can be named", () => {
  for (const kind of ["deposit", "claim", "pauseTrades", "exitTogether", "constructor", "", null, 3]) assert.ok(no({ kind, spend, trade, payment }), String(kind));
  const r = ask({ kind: "buy", spend: { ...spend, to: OTHER }, trade: { ...trade, value: "5", data: "0x1234" }, to: OTHER, data: "0xdeadbeef" });
  assert.deepEqual(Object.keys(r).sort(), ["kind", "spend", "trade"]);
  if ("error" in r || r.kind !== "buy") throw new Error();
  assert.deepEqual(Object.keys(r.trade).sort(), ["amount", "deadline", "fee", "feeTo", "minOut", "token"]);
  assert.deepEqual(Object.keys(r.spend).sort(), ["change", "inner", "nullifiers", "proof", "root"]);
  assert.equal(decodeFunctionData({ abi: VAULT_ABI, data: callData.buy(r.spend, r.trade) }).functionName, "buy");
});

test("broken values are refused before anything is asked from the chain", () => {
  const bad = [null, 5, [], {}, { ...spend, root: w(1).toUpperCase() }, { ...spend, root: hex32(P) }, { ...spend, nullifiers: [w(2)] }, { ...spend, nullifiers: [w(2), w(2)] }, { ...spend, nullifiers: [w(2), w(3), w(4)] }, { ...spend, proof: "0x" }, { ...spend, proof: `0x${"11".repeat(20_000)}` }, { ...spend, proof: `0x${"zz".repeat(9024)}` }];
  for (const s of bad) assert.equal(readSpend(s), null);
  for (const amount of ["-1", "1.5", "0x10", "", 5, null, "9".repeat(40)]) assert.ok(no({ kind: "buy", spend, trade: { ...trade, amount } }), String(amount));
});

test("a round takes only the three sizes and a payable receiver", () => {
  const j = { spend, to: OTHER, size: RULES.sizes[0].toString(), deadline: "5" };
  assert.ok(readJoin(j));
  assert.equal(readJoin({ ...j, size: "1" }), null);
  assert.equal(readJoin({ ...j, to: ZERO }), null);
});

test("fees cover the gas with a margin and are coarse", () => {
  const gwei = 10n ** 9n;
  for (const p of [gwei / 50n, gwei / 10n]) for (const k of ["buy", "sell", "withdraw", "together"] as const) assert.equal(feeFor(k, p) % 10n ** 13n, 0n);
  assert.ok(feeFor("buy", gwei / 50n) >= 4_012_210n * (gwei / 50n));
  assert.ok(feeFor("buy", gwei / 50n) < RULES.maxFee);
  assert.ok(GAS_LIMIT.group < 32_000_000n);
});

test("rounds end on the hour, and a round about to end is not offered", () => {
  const end = now + 3600; // `now` is a full hour
  assert.equal(roundEnd(now, 3600), end);
  assert.equal(roundEnd(now + 5, 3600), end);
  assert.equal(roundEnd(end - 30, 3600), end + 3600);
  assert.equal(roundEnd(end, 3600), end + 3600);
  assert.ok(GRACE > 0);
});
