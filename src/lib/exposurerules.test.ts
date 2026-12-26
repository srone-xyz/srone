import assert from "node:assert/strict";
import { test } from "node:test";
import { budget, hoursOf, plainName, plainSymbol, sortMoves, tradesIn, type TxFacts, type WalletLog } from "./exposurerules";
import { PONS } from "@/config/contracts";
import { TOPICS, cleanName, word } from "./pons";

const at = (n: number) => `0x${n.toString(16).padStart(40, "0")}`;
const [ME, OTHER, TOKEN, FAKE, POOL, SPREADER] = [1, 2, 3, 4, 5, 6].map(at);
const V3 = "0xc42079f94a6350d7e6235f29174924f928cc2ac818eb64fed8004e115fbcca67";
const amount = (n: number | bigint) => `0x${BigInt(n).toString(16).padStart(64, "0")}`;
const moved = (token: string, from: string, to: string, n: number | bigint, tx = "0xaa", block = 100): WalletLog => ({ address: token, topics: [TOPICS.transfer, word(from), word(to)], data: amount(n), transactionHash: tx, blockNumber: `0x${block.toString(16)}`, logIndex: "0x1" });
const swap = (emitter: string, topic: string = TOPICS.swap) => ({ address: emitter, topics: [topic, amount(7)], data: "0x" });
const tx = (from: string, logs: TxFacts["logs"] = [], value = 0n): TxFacts => ({ from, value, logs });

test("a movement reported in somebody else's transaction is never this wallet's own", () => {
  const poison = moved(FAKE, ME, OTHER, 5);
  const r = sortMoves(ME, [poison], new Map([["0xaa", tx(OTHER, [poison])]]), new Set());
  assert.deepEqual([r.own.length, r.apart.length], [0, 1]);
});

test("payments received in somebody else's transaction stand apart too, also with a real token", () => {
  const dust = moved(TOKEN, OTHER, ME, 1);
  const r = sortMoves(ME, [dust], new Map([["0xaa", tx(OTHER, [dust])]]), new Set([TOKEN]));
  assert.deepEqual([r.own.length, r.apart.length], [0, 1]);
});

test("a verified token that a spender moved for the wallet counts, but not a transfer of nothing", () => {
  const facts = new Map([["0xaa", tx(OTHER)]]);
  const real = sortMoves(ME, [moved(TOKEN, ME, POOL, 5)], facts, new Set([TOKEN]));
  assert.equal(real.own[0]?.how, "allowed");
  // Anybody may call transferFrom(victim, x, 0) on an honest token, without any approval.
  assert.equal(sortMoves(ME, [moved(TOKEN, ME, POOL, 0)], facts, new Set([TOKEN])).own.length, 0);
});

test("what the wallet signed counts, except transfers of nothing", () => {
  const facts = new Map([["0xaa", tx(ME)]]);
  assert.equal(sortMoves(ME, [moved(TOKEN, ME, OTHER, 5)], facts, new Set()).own[0]?.how, "signed");
  assert.equal(sortMoves(ME, [moved(TOKEN, ME, OTHER, 0)], facts, new Set()).own.length, 0);
});

test("an unknown transaction is an error, not a guess", () => {
  assert.throws(() => sortMoves(ME, [moved(TOKEN, ME, OTHER, 5)], new Map(), new Set()));
});

test("tokens sent through a splitter are not a sale", () => {
  const logs = [moved(TOKEN, ME, SPREADER, 5), moved(TOKEN, SPREADER, OTHER, 5)];
  assert.deepEqual(tradesIn(ME, tx(ME, logs)), []);
});

test("a swap elsewhere in the transaction does not turn a payment into a sale", () => {
  assert.deepEqual(tradesIn(ME, tx(ME, [moved(TOKEN, ME, OTHER, 5), swap(PONS.poolManager)])), []);
});

test("sold and bought need a pool that swapped and touched this very token", () => {
  const sell = tradesIn(ME, tx(ME, [moved(TOKEN, ME, SPREADER, 5), moved(TOKEN, SPREADER, PONS.poolManager, 5), swap(PONS.poolManager)]));
  assert.deepEqual(sell, [{ token: TOKEN, side: "sell", raw: 5n }]);
  const buy = tradesIn(ME, tx(ME, [swap(POOL, V3), moved(TOKEN, POOL, ME, 9)], 3n));
  assert.deepEqual(buy, [{ token: TOKEN, side: "buy", raw: 9n }]);
  assert.deepEqual(tradesIn(ME, tx(OTHER, [swap(POOL, V3), moved(TOKEN, POOL, ME, 9)])), [], "signed by another wallet");
});

test("a v4 swap event counts only from the real PoolManager", () => {
  assert.deepEqual(tradesIn(ME, tx(ME, [swap(FAKE), moved(TOKEN, FAKE, ME, 9)])), []);
});

test("a token that came and went in one transaction counts with the difference", () => {
  const logs = [swap(POOL, V3), moved(TOKEN, POOL, ME, 9), moved(TOKEN, ME, OTHER, 4)];
  assert.deepEqual(tradesIn(ME, tx(ME, logs)), [{ token: TOKEN, side: "buy", raw: 5n }]);
  assert.deepEqual(tradesIn(ME, tx(ME, [swap(POOL, V3), moved(TOKEN, POOL, ME, 9), moved(TOKEN, ME, OTHER, 9)])), []);
});

test("the wallet's own transactions have a budget of their own, strangers another", () => {
  const list: WalletLog[] = [];
  const signers = new Map<string, string>();
  for (let i = 0; i < 40; i++) {
    const mine = i % 10 === 0; // four, the oldest among them
    list.push(moved(TOKEN, ME, OTHER, 1, `0x${i}`, 100 + i));
    signers.set(`0x${i}`, mine ? ME : OTHER);
  }
  const r = budget(ME, list, signers, { ownTx: 3, perTx: 5, others: 7 });
  assert.deepEqual(r.mine.map((l) => l.transactionHash), ["0x30", "0x20", "0x10"]);
  assert.deepEqual([r.others.length, r.othersTotal, r.left], [7, 36, { own: 1, big: 0 }]);
  assert.deepEqual(budget(ME, list, signers, { ownTx: 9, perTx: 5, others: 7 }).left, { own: 0, big: 0 });
});

test("one oversized transaction is skipped, not the end of the reading", () => {
  const big = Array.from({ length: 6 }, () => moved(TOKEN, ME, OTHER, 1, "0x9", 90));
  const r = budget(ME, [...big, moved(TOKEN, ME, OTHER, 1, "0x1", 10)], new Map([["0x9", ME], ["0x1", ME]]), { ownTx: 5, perTx: 5, others: 5 });
  assert.deepEqual([r.mine.map((l) => l.transactionHash), r.left], [["0x1"], { own: 0, big: 1 }]);
});

test("the hours of the day exist only for a whole, uncut day", () => {
  const day = 1_800_000_000 - (1_800_000_000 % 86_400);
  const times = [day + 5 * 3600, day + 5 * 3600 + 10, day + 16 * 3600];
  const full = hoursOf(times, { from: day, to: day + 86_300, whole: true, cut: false })!;
  assert.deepEqual([full[5], full[16], full.reduce((a, b) => a + b, 0)], [2, 1, 3]);
  assert.equal(hoursOf(times, { from: day, to: day + 86_300, whole: false, cut: false }), null);
  assert.equal(hoursOf(times, { from: day, to: day + 86_300, whole: true, cut: true }), null);
  // More than a day was read: an hour must not be counted on two days.
  const long = hoursOf([day + 60, day + 86_400 + 60], { from: day, to: day + 86_400 + 600, whole: true, cut: false })!;
  assert.equal(long[0], 1);
});

test("symbols that imitate, advertise or carry a link are replaced by the address of the token", () => {
  const short = plainSymbol("x.com", TOKEN);
  assert.match(short, /^0x0000…/);
  for (const bad of ["\u0395\u03a4\u0397", "\u0415TH", "ETH", "weth", "USDC", "visit t.me/x", "discord.gg/abc", "claim-now.xyz", "https://a", "", "\uff25\uff34\uff28"]) assert.equal(plainSymbol(bad, TOKEN), short, bad);
  for (const good of ["WETO", "PEPE2", "$CAT", "\u732b", "A.I", "Caf\u00e9"]) assert.equal(plainSymbol(good, TOKEN), good);
});

test("the string that is checked is the string that is shown", () => {
  const short = plainSymbol("x.com", TOKEN);
  // Cut after 14 letters it would have become harmless, or the other way round: cleaned, it becomes an imitation.
  for (const bad of ["E\u115fTH", "\u3164ETH\u1160", "E\u034fT\u00adH", " E T H ", "USD\u200dC", "\u2800ETH", "\u3164", "ETH\u{e0041}", "x\u200b.com"]) assert.equal(plainSymbol(bad, TOKEN), short, JSON.stringify(bad));
  const long = plainSymbol("ETH           long tail", TOKEN);
  assert.equal(long, plainSymbol(long, TOKEN), "what comes out passes the same test again");
  assert.equal(cleanName("A\u115f\u1160\u3164\uffa0\u2800B"), "AB");
  assert.equal(cleanName("\u{1f600}".repeat(9), 4), "\u{1f600}".repeat(4), "no half characters");
});

test("names follow the same rule as symbols", () => {
  assert.equal(plainName("Good Cat"), "Good Cat");
  for (const bad of ["\u0415thereum", "Visit scam.xyz now", "Ethereum", "USD Coin", "\u3164"]) assert.equal(plainName(bad), "Name not shown", JSON.stringify(bad));
});
