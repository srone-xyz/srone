import assert from "node:assert/strict";
import { test } from "node:test";
import { exact, parseAmount, showAmount, smallPrice } from "./amount";
import { DEPLOY_GAS, creationInput, setupProblem, vaultArgs, type Creation } from "./deploy";
import { EMPTY_PAPER, START, paperBuy, paperSell } from "./paper";
import { candles, cleanName, keyFrom, poolId, readSwap, type Launch } from "./pons";
import creation from "./contracts/creation.json";

const T = `0x${"11".repeat(20)}`;
const HOOK = `0x${"22".repeat(20)}`;
const ZERO = `0x${"00".repeat(20)}`;
const launch: Launch = { token: T, deployer: ZERO, pairToken: ZERO, poolFee: 0, tickSpacing: 200, creatorTaxBps: 0, phase: 2, exists: true };
const E = 10n ** 18n;

test("the site finds a pool by the same rule as the vault", () => {
  assert.ok(keyFrom(T, launch, HOOK));
  for (const [l, h] of [[null, HOOK], [{ ...launch, exists: false }, HOOK], [{ ...launch, phase: 1 }, HOOK], [{ ...launch, pairToken: HOOK }, HOOK], [{ ...launch, token: HOOK }, HOOK], [launch, ZERO], [launch, null]] as const) assert.equal(keyFrom(T, l, h), null);
  assert.match(poolId(keyFrom(T, launch, HOOK)!), /^0x[0-9a-f]{64}$/);
});

test("a swap event becomes a side, two amounts and a price", () => {
  const w = (n: bigint) => BigInt.asUintN(256, n).toString(16).padStart(64, "0");
  // 1,000 tokens for one ETH: the root of 1000 in 96-bit fixed point.
  const root = BigInt(Math.round(Math.sqrt(1000) * 2 ** 48)) * 2n ** 48n;
  const s = readSwap({ data: `0x${w(-E)}${w(990n * E)}${w(root)}${w(1n)}${w(0n)}${w(0n)}`, blockNumber: "0x10", transactionHash: "0x" })!;
  assert.ok(s.buy && s.eth === 1 && s.tokens === 990 && Math.abs(s.price - 0.001) < 1e-9 && s.block === 16);
  assert.equal(readSwap({ data: "0x", blockNumber: "0x1", transactionHash: "0x" }), null);
  const c = candles([{ ...s, price: 1 }, { ...s, price: 3 }, { ...s, block: 100, price: 2 }], (b) => b, 60);
  assert.deepEqual(c.map((x) => [x.t, x.o, x.h, x.l, x.c, x.v]), [[0, 1, 3, 1, 3, 2], [60, 3, 3, 2, 2, 1]]);
});

test("names from strangers cannot turn the text around", () => {
  assert.equal(cleanName("A\u202eB\u0000C\u200b  "), "ABC");
  assert.equal(cleanName("x".repeat(99)).length, 24);
});

test("paper money adds up", () => {
  let p = paperBuy(EMPTY_PAPER, T, "T", E / 10n, 1000n, 1);
  assert.equal(BigInt(p.eth), START - E / 10n);
  p = paperSell(p, T, 500n, E / 5n, 2);
  assert.deepEqual([p.bags[T].amount, p.bags[T].cost], ["500", (E / 20n).toString()]);
  p = paperSell(p, T, 500n, 0n, 3);
  assert.equal(p.bags[T], undefined);
  assert.throws(() => paperSell(p, T, 1n, 1n, 4));
  assert.throws(() => paperBuy(p, T, "T", 9n * E, 1n, 4));
});

test("amounts: no rounding up, no silent zero", () => {
  assert.equal(parseAmount("0.02"), E / 50n);
  for (const bad of ["1,5", "-1", "1e5", "", ".5", "1.0000000000000000001"]) assert.equal(parseAmount(bad), null, bad);
  assert.equal(showAmount(E / 50n), "0.02");
  assert.equal(showAmount(1n), "0.000000000000000001");
  assert.equal(showAmount(1234567n * E + E / 2n), "1,234,567.5");
  assert.equal(showAmount(999999999999999999n), "0.99999");
  assert.equal(parseAmount(exact(123456789012345678901n)), 123456789012345678901n);
  assert.deepEqual(smallPrice(0.0000521), { text: "", zeros: 4, digits: "521" });
});

test("deployment input: every library filled in, and no vault without an owner and a team", () => {
  const LIST = creation as unknown as Creation[];
  const at = Object.fromEntries(LIST.map((c, i) => [c.name, `0x${String(i + 1).repeat(40)}`]));
  const setup = { owner: T, team: [HOOK] };
  for (const c of LIST) {
    assert.match(creationInput(c, at, setup), /^0x[0-9a-f]+$/i);
    assert.ok(DEPLOY_GAS[c.name] > 0);
  }
  const vault = LIST.find((c) => c.name === "SroneVault")!;
  assert.throws(() => creationInput(vault, at));
  assert.throws(() => creationInput(vault, {}, setup));
  for (const s of [{ owner: "", team: [HOOK] }, { owner: ZERO, team: [HOOK] }, { owner: T, team: [] }, { owner: T, team: ["0x12"] }]) assert.ok(setupProblem(s));
  assert.ok(vaultArgs(at.SroneSpendVerifier, setup).endsWith(HOOK.slice(2)));
});
