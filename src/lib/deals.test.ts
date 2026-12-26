import assert from "node:assert/strict";
import { test } from "node:test";
import { MONEY } from "@/config/contracts";
import { dayOf, joinTrades, postText, summary, type Leg } from "./deals";
import { tradesIn } from "./exposurerules";
import { TOPICS, curveOf, readCurve, word, type Launch } from "./pons";

const USDG = Object.keys(MONEY)[0];
const [CAT, DOG, POOL] = [1, 2, 3].map((n) => `0x${String(n).repeat(40)}`);
const leg = (side: "buy" | "sell", token: string, tx = "0xaa", eth: string | null = null): Leg => ({ tx, time: 1_800_000_000, token, symbol: token.slice(0, 5), side, amount: "5", eth });
const move = (token: string, tx = "0xaa", time = 1_800_000_000) => ({ tx, time, token, other: POOL });

test("a sale for money and a purchase with money are one line each", () => {
  const [sold, ...none] = joinTrades([leg("sell", CAT), leg("buy", USDG)], [move(CAT), move(USDG)]);
  assert.deepEqual([sold.kind, sold.main.token, sold.against?.token, none.length], ["sell", CAT, USDG, 0]);
  const [bought] = joinTrades([leg("sell", USDG), leg("buy", CAT)], [move(CAT), move(USDG)]);
  assert.deepEqual([bought.kind, bought.main.token, bought.against?.token], ["buy", CAT, USDG]);
  const [swapped] = joinTrades([leg("buy", DOG), leg("sell", CAT)], [move(CAT), move(DOG)]);
  assert.deepEqual([swapped.kind, swapped.main.token, swapped.against?.token], ["swap", CAT, DOG]);
});

test("nothing is joined that is not certain", () => {
  const pair = [leg("sell", CAT), leg("buy", USDG)];
  assert.equal(joinTrades(pair, [move(CAT), move(USDG), move(DOG)]).length, 2, "a third token moved");
  assert.equal(joinTrades([leg("sell", CAT), leg("buy", USDG, "0xaa", "0.1")], [move(CAT), move(USDG)]).length, 2, "ETH went along");
  assert.equal(joinTrades([leg("sell", CAT), leg("buy", USDG, "0xbb")], [move(CAT), move(USDG, "0xbb")]).length, 2, "two transactions");
  assert.equal(joinTrades([...pair, leg("buy", DOG)], [move(CAT), move(USDG), move(DOG)]).length, 3);
});

test("the day counts trades once, leaves money out of the tokens, and names an hour only when one stands out", () => {
  const day = 1_800_000_000 - (1_800_000_000 % 86_400);
  const f = { from: day, to: day + 86_300, cut: false, trades: [leg("sell", CAT), leg("buy", USDG)], moves: [move(CAT, "0xaa", day + 9 * 3600), move(USDG, "0xaa", day + 9 * 3600)] };
  const d = dayOf(f, true);
  assert.deepEqual([d.deals.length, d.tokens, d.partners, d.busiest], [1, 1, 1, 9]);
  assert.equal(summary(d), "1 trade in 24 hours, most active around 09:00 UTC.");
  assert.equal(dayOf({ ...f, moves: [move(CAT, "0xaa", day + 60), move(USDG, "0xaa", day + 7200)] }, true).busiest, null);
  const cut = dayOf({ ...f, cut: true }, true);
  assert.deepEqual([cut.busiest, summary(cut)], [null, "At least 1 trade in 24 hours."]);
  assert.equal(dayOf(f, false).busiest, null, "not read to the end");
  assert.equal(summary(dayOf({ ...f, trades: [] }, true)), "No trades in 24 hours.");
  assert.doesNotMatch(postText(d), /0x/);
});

test("a purchase on a bonding curve of Pons is a trade", () => {
  const amount = `0x${"9".padStart(64, "0")}`;
  const logs = [{ address: POOL, topics: [TOPICS.curveBuy, word(DOG), word(DOG)], data: "0x" }, { address: CAT, topics: [TOPICS.transfer, word(POOL), word(DOG)], data: amount }];
  assert.deepEqual(tradesIn(DOG, { from: DOG, value: 1n, logs }), [{ token: CAT, side: "buy", raw: 9n }]);
});

test("a curve is shown only while the token trades on it, and only with a full answer", () => {
  const l: Launch = { token: CAT, deployer: DOG, pairToken: `0x${"0".repeat(40)}`, poolFee: 0, tickSpacing: 200, creatorTaxBps: 0, phase: 0, exists: true, curve: POOL, graduationThreshold: 4n * 10n ** 18n };
  assert.equal(curveOf(l)?.address, POOL);
  for (const other of [{ phase: 1 }, { phase: 2 }, { pairToken: USDG }, { exists: false }]) assert.equal(curveOf({ ...l, ...other }), null);
  const r = readCurve(4n * 10n ** 18n, 10n ** 18n, [2n * 10n ** 18n, 10n ** 27n], false)!;
  assert.deepEqual([r.curve, r.price], [{ raised: 1, goal: 4, full: false }, 2e-9]);
  assert.equal(readCurve(4n, null, [1n, 1n], false), null);
  assert.equal(readCurve(4n, 1n, null, false), null);
});
