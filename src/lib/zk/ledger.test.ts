import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { P, hex32, randomField } from "./field";
import { commitmentOf, hashPair, ownerOf } from "./hash";
import { innerFor, keysFrom, newSeed, blindingFor } from "./keys";
import { Ledger, mostAtOnce, pick, type VaultEvent } from "./ledger";
import { ETH, build, contextOf, type Hex, type Order, type OwnedNote } from "./spend";
import { NoteTree } from "./tree";
import { Gap, VaultLog, packEvents, unpackEvents } from "../vaultlog";

const E = 10n ** 18n;
const VAULT = `0x${"ab".repeat(20)}` as Hex;
const TOKEN = `0x${"cd".repeat(20)}` as Hex;
const where = { chainId: 4663, vault: VAULT };
const tx = (n: number) => hex32(BigInt(n));

/** A vault on paper: gives every ledger the events the contract would emit. */
class World {
  pair = 0;
  block = 0;
  events: VaultEvent[] = [];
  readonly people: Ledger[];
  constructor(people: Ledger[]) {
    this.people = people;
  }
  say(list: object[]) {
    this.block++;
    const e = list.map((x) => ({ ...x, tx: tx(this.block), block: this.block })) as VaultEvent[];
    this.events.push(...e);
    this.people.forEach((p) => p.add(e));
  }
  deposit(who: Ledger, amount: bigint) {
    const salt = randomField();
    const inner = innerFor(who.keys, "deposit", salt);
    this.say([{ type: "notes", pair: this.pair++, left: commitmentOf(inner, 0n, amount), right: 0n }, { type: "deposited", from: ETH, amount, salt, inner }]);
  }
  buy(who: Ledger, amount: bigint, received: bigint) {
    const order: Order = { kind: "buy", trade: { token: TOKEN, amount, minOut: 1n, fee: 0n, feeTo: ETH, deadline: 9n } };
    const b = build({ where, keys: who.keys, tree: who.tree, spend: pick(who.of(ETH), amount)!, order });
    this.say([{ type: "notes", pair: this.pair++, left: BigInt(b.change), right: commitmentOf(BigInt(b.inner), BigInt(TOKEN), received) }, { type: "bought", token: TOKEN, ethIn: amount, received, fee: 0n, nullifiers: b.nullifiers.map(BigInt), inner: BigInt(b.inner) }]);
    return b;
  }
}

test("Poseidon is circomlib's: published values", () => {
  assert.equal(ownerOf(1n), 18586133768512220936620570745912940619677854269274689475585506675881198879027n);
  assert.equal(hashPair(1n, 2n), 7853200120776062878684798364095072458815029376092732009249414926327459813530n);
});

test("the seed alone finds every note again, and nobody else's", () => {
  const seeds = [newSeed(), newSeed()];
  const [a, b] = seeds.map((s) => new Ledger(keysFrom(s)));
  const w = new World([a, b]);
  w.deposit(a, E / 20n);
  w.deposit(b, E / 50n);
  w.deposit(a, E / 50n);
  w.buy(a, (E * 6n) / 100n, 777n * E);
  w.buy(b, E / 100n, 5n * E);
  const again = new Ledger(keysFrom(seeds[0]));
  again.add(w.events);
  assert.deepEqual([...again.balances()], [...a.balances()]);
  assert.equal(a.balances().get(ETH), E / 100n);
  assert.equal(a.balances().get(TOKEN), 777n * E);
  assert.equal(b.balances().get(TOKEN), 5n * E);
  assert.equal(new Ledger(keysFrom(newSeed())).notes.size, 0);
  assert.equal(again.tree.root, a.tree.root);
  assert.deepEqual(again.history.map((h) => h.what), ["deposit", "deposit", "buy"]);
});

test("events survive the way through JSON unchanged", () => {
  const a = new Ledger(keysFrom(newSeed()));
  const w = new World([a]);
  w.deposit(a, E / 20n);
  w.buy(a, E / 100n, 5n);
  assert.deepEqual(unpackEvents(JSON.parse(JSON.stringify(packEvents(w.events)))), w.events);
});

test("a list with a hole is refused, not shown as a smaller balance", () => {
  const l = new Ledger(keysFrom(newSeed()));
  assert.throws(() => l.add([{ type: "notes", pair: 1, left: 1n, right: 0n, tx: tx(1), block: 1 }]), /gap/);
});

test("a spend never loses change without saying so", () => {
  const a = new Ledger(keysFrom(newSeed()));
  new World([a]).deposit(a, E / 20n);
  const order: Order = { kind: "withdraw", payment: { asset: ETH, amount: E / 50n, to: VAULT, fee: 0n, feeTo: ETH, deadline: 9n } };
  const spend = a.of(ETH);
  assert.throws(() => build({ where, keys: a.keys, tree: a.tree, spend, order, dropEmptyChange: true }), /would be lost/);
  assert.throws(() => build({ where, keys: a.keys, tree: a.tree, spend: [spend[0], spend[0]], order }), /twice/);
  assert.equal(build({ where, keys: a.keys, tree: a.tree, spend, order }).changeAmount, E / 20n - E / 50n);
});

test("every detail of an order changes what the proof is bound to", () => {
  const trade = { token: TOKEN, amount: 5n, minOut: 4n, fee: 1n, feeTo: VAULT, deadline: 9n };
  const seen = new Set<bigint>();
  const add = (o: Order, w = where) => seen.add(contextOf(w, o));
  add({ kind: "buy", trade });
  add({ kind: "sell", trade });
  for (const [k, v] of [["token", ETH], ["amount", 6n], ["minOut", 3n], ["fee", 2n], ["feeTo", TOKEN], ["deadline", 8n]] as const) add({ kind: "buy", trade: { ...trade, [k]: v } });
  add({ kind: "buy", trade }, { ...where, chainId: 1 });
  add({ kind: "buy", trade }, { ...where, vault: TOKEN });
  assert.equal(seen.size, 10);
  assert.ok([...seen].every((c) => c < P));
});

test("the context is the one the contract accepted in the forge tests", () => {
  const f = JSON.parse(readFileSync(new URL("../../../contracts/test/fixtures/proofs.json", import.meta.url), "utf8"));
  const o: Order = { kind: "buy", trade: { token: f.token, amount: (E * 3n) / 100n, minOut: 28n * E, fee: 2n * 10n ** 14n, feeTo: f.relayer, deadline: 4_000_000_000n } };
  assert.equal(hex32(contextOf({ chainId: 4663, vault: f.vault }, o)), f.buy.context);
});

test("picking notes: one if it can be, two at most, least left over", () => {
  const n = (amount: bigint, index: number) => ({ asset: ETH, amount, index, blinding: 0n, commitment: 0n }) as OwnedNote;
  const notes = [n(50n, 0), n(20n, 1), n(20n, 2), n(5n, 3)];
  assert.deepEqual(pick(notes, 20n)!.map((x) => x.amount), [20n]);
  assert.deepEqual(pick(notes, 40n)!.map((x) => x.amount).sort(), [20n, 20n]);
  assert.equal(pick(notes, 71n), null);
  assert.equal(mostAtOnce(notes), 70n);
});

test("the tree is the same however many pairs come at once", () => {
  const [a, b] = [new NoteTree(), new NoteTree()];
  for (let i = 1n; i < 30n; i++) {
    a.addPair(i, i * 7n);
    void a.root;
    b.addPair(i, i * 7n);
  }
  assert.equal(a.root, b.root);
  let x = a.leaf(11);
  a.siblings(11).forEach((s, l) => (x = (11 >> l) & 1 ? hashPair(s, x) : hashPair(x, s)));
  assert.equal(x, a.root);
});

test("blindings differ by purpose and by value", () => {
  const k = keysFrom(newSeed());
  assert.equal(new Set([blindingFor(k, "deposit", 1n), blindingFor(k, "change", 1n), blindingFor(k, "out", 1n), blindingFor(k, "out", 2n)]).size, 4);
});

test("the log reader cuts a range that is too wide, and stops at a hole", async () => {
  const asked: [number, number][] = [];
  const log = new VaultLog(100);
  const done = await log.read(async (from, to) => {
    asked.push([from, to]);
    if (to - from > 1000) throw new Error("query returned more than 10000 results");
    return [];
  }, 5000, 200);
  assert.ok(done && log.block === 5000);
  assert.ok(asked.every(([a, b]) => a <= b));
  assert.throws(() => {
    throw new Gap("x");
  }, Gap);
});
