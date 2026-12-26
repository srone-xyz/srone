// How easy is it to say whose deposit paid for a trade or a withdrawal? Simulated users on a local fork, then a program that guesses.
//   ANVIL=/path/to/anvil npx tsx scripts/linking.mts <token> <token> <token>        three Pons tokens that the vault can trade
// The users are made up, not real ones. Deposits, trades, withdrawals and proofs are real transactions on the fork, so the program sees
// exactly what an explorer shows. It is run a second time with what the operator of the site and of the relayer sees as well.
import { URL_, deployAll, pub, startFork, walletOf } from "./chain-lib.mts";
import { Ledger, type VaultEvent } from "../src/lib/zk/ledger";
import { innerFor, keysFrom, newSeed } from "../src/lib/zk/keys";
import { hex32, randomField } from "../src/lib/zk/field";
import { nodeProver } from "../src/lib/zk/node";
import { ETH, build, spendOf, type Hex, type Order, type OwnedNote } from "../src/lib/zk/spend";
import { callData, type RawLog } from "../src/lib/sronevault";
import { VaultLog } from "../src/lib/vaultlog";

const TOKENS = process.argv.slice(2, 5) as Hex[];
if (TOKENS.length !== 3) throw new Error("usage: linking.mts <token> <token> <token>");
const [ROUNDS, USERS] = [Number(process.env.ROUNDS ?? 4), 10];
const E = 10n ** 18n;
const MIN = 60;

/** Blocks are only made for transactions here, so waiting for a next block would never end. */
async function landed(hash: Hex) {
  for (let i = 0; i < 3000; i++) {
    const r = await pub.getTransactionReceipt({ hash }).catch(() => null);
    if (r) return r;
    await new Promise((x) => setTimeout(x, 100));
  }
  throw new Error("A transaction did not land.");
}
/** The same run for the same number. */
function dice(seed: number) {
  let a = seed;
  const next = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { next, chance: (p: number) => next() < p, pick: <T,>(list: readonly T[]) => list[Math.floor(next() * list.length)], wait: (median: number) => (-Math.log(1 - next()) / Math.LN2) * median };
}

/* ---- what a run leaves behind ---- */
type Deposit = { user: number; from: Hex; amount: bigint; time: number };
type Use = { user: number; kind: "buy" | "sell" | "withdraw"; time: number; token?: Hex; paid: bigint; got: bigint; to?: Hex; ip: string };
type Visit = { ip: string; from: number; to: number };
type World = { deposits: Deposit[]; uses: Use[]; visits: Visit[]; earlier: Map<Hex, Hex> };

async function simulate(seed: number, prover: Awaited<ReturnType<typeof nodeProver>>): Promise<World> {
  const d = dice(seed);
  const ask = (method: string, params: unknown[]) => pub.request({ method, params } as never) as Promise<unknown>;
  const owner = walletOf(0);
  const relayer = walletOf(1);
  const people = Array.from({ length: USERS }, (_, i) => `0x${(BigInt(seed) * 1000n + BigInt(i) + (0xabcn << 140n)).toString(16).padStart(40, "0")}` as Hex);
  for (const p of people) await ask("anvil_setBalance", [p, `0x${E.toString(16)}`]);
  const { vault, block } = await deployAll(owner.account.address.toLowerCase() as Hex, people);
  const log = new VaultLog(block);
  const events: VaultEvent[] = [];
  const read = async () => {
    const before = log.events.length;
    await log.read(async (a, b) => (await ask("eth_getLogs", [{ address: vault, fromBlock: `0x${a.toString(16)}`, toBlock: `0x${b.toString(16)}` }])) as RawLog[], Number(await pub.getBlockNumber({ cacheTime: 0 })));
    const fresh = log.events.slice(before);
    events.push(...fresh);
    for (const l of ledgers) l.add(fresh);
    return fresh;
  };
  const ledgers = people.map(() => new Ledger(keysFrom(newSeed())));
  const world: World = { deposits: [], uses: [], visits: [], earlier: new Map() };
  const start = Number((await pub.getBlock()).timestamp) + 60;
  let clock = start;
  const moveTo = async (t: number) => {
    clock = Math.max(clock + 1, Math.round(t));
    await ask("evm_setNextBlockTimestamp", [clock]);
  };

  /* Ordinary behaviour, fixed before anything happens. */
  const plans = people.map((from, i) => ({
    i,
    from,
    ip: `ip-${i}`,
    deposits: Array.from({ length: d.pick([1, 1, 1, 2, 2, 3]) }, () => d.pick([5n, 20n, 20n, 50n])),
    trips: d.pick([1, 1, 2]),
    // Four of ten take the money back to the wallet it came from, two to another wallet that has dealt with it before, four to a new one.
    to: d.next(),
    next: start + d.next() * 8 * 60 * MIN,
    step: 0,
  }));
  type Plan = (typeof plans)[number];
  const online = (p: Plan) => {
    // A phone changes its network now and then.
    if (d.chance(0.15)) p.ip = `ip-${p.i}-${Math.floor(d.next() * 1e6)}`;
    world.visits.push({ ip: p.ip, from: clock - d.wait(3) * MIN, to: clock + d.wait(4) * MIN });
  };
  const biggest = (i: number, asset: Hex) => [...ledgers[i].notes.values()].filter((n) => n.asset.toLowerCase() === asset.toLowerCase()).sort((a, b) => (b.amount > a.amount ? 1 : -1)).slice(0, 2);
  const total = (n: OwnedNote[]) => n.reduce((s, x) => s + x.amount, 0n);
  const FEE = E / 10_000n;

  async function spend(p: Plan, order: Exclude<Order, { kind: "together" }>, notes: OwnedNote[]) {
    const amount = order.kind === "withdraw" ? order.payment.amount : order.trade.amount;
    const used = notes[0].amount >= amount ? notes.slice(0, 1) : notes;
    const b = build({ where: { chainId: 4663, vault }, keys: ledgers[p.i].keys, tree: ledgers[p.i].tree, spend: used, order });
    const s = spendOf(b, await prover.prove(b));
    const data = order.kind === "withdraw" ? callData.withdraw(s, order.payment) : order.kind === "buy" ? callData.buy(s, order.trade) : callData.sell(s, order.trade);
    const hash = await relayer.sendTransaction({ to: vault, data, gas: 6_000_000n });
    const r = await landed(hash);
    if (r.status !== "success") throw new Error(`${order.kind} failed`);
    online(p);
    const e = (await read()).find((x) => x.type === "bought" || x.type === "sold" || x.type === "withdrawn")!;
    if (e.type === "bought") world.uses.push({ user: p.i, kind: "buy", time: clock, token: e.token, paid: e.ethIn, got: e.received, ip: p.ip });
    if (e.type === "sold") world.uses.push({ user: p.i, kind: "sell", time: clock, token: e.token, paid: e.amount, got: e.credited, ip: p.ip });
    if (e.type === "withdrawn") world.uses.push({ user: p.i, kind: "withdraw", time: clock, paid: e.amount, got: e.amount - e.fee, to: e.to, ip: p.ip });
  }
  const dueAt = () => BigInt(clock + 3600);
  const feeTo = relayer.account.address.toLowerCase() as Hex;

  /** One step of one person. Returns the minutes until the next one, or null at the end. */
  async function act(p: Plan): Promise<number | null> {
    await moveTo(p.next);
    if (p.step < p.deposits.length) {
      const amount = (p.deposits[p.step++] * E) / 1000n;
      const salt = randomField();
      await ask("anvil_impersonateAccount", [p.from]);
      const hash = (await ask("eth_sendTransaction", [{ from: p.from, to: vault, value: `0x${amount.toString(16)}`, data: callData.deposit(hex32(innerFor(ledgers[p.i].keys, "deposit", salt)), hex32(salt)), gas: "0x200000" }])) as Hex;
      if ((await landed(hash)).status !== "success") throw new Error("a deposit failed");
      online(p);
      world.deposits.push({ user: p.i, from: p.from, amount, time: clock });
      await read();
      return p.step < p.deposits.length ? d.wait(4) : d.wait(15);
    }
    const doing = p.step - p.deposits.length;
    if (doing < p.trips * 2) {
      p.step++;
      if (doing % 2 === 0) {
        const notes = biggest(p.i, ETH);
        const have = total(notes);
        const share = d.pick([25n, 50n, 50n, 100n]);
        const amount = share === 100n ? have : (((have * share) / 100n) / (E / 1000n)) * (E / 1000n);
        if (amount <= FEE * 2n) return 1;
        await spend(p, { kind: "buy", trade: { token: d.pick(TOKENS), amount, minOut: 1n, fee: FEE, feeTo, deadline: dueAt() } }, notes);
        return d.wait(35);
      }
      const token = TOKENS.find((t) => biggest(p.i, t).length);
      if (!token) return 1;
      const notes = biggest(p.i, token);
      // Seven of ten sell all of it.
      const amount = d.chance(0.7) ? total(notes) : total(notes) / 2n;
      await spend(p, { kind: "sell", trade: { token, amount, minOut: 1n, fee: FEE, feeTo, deadline: dueAt() } }, notes);
      return d.wait(20);
    }
    const notes = biggest(p.i, ETH);
    const have = total(notes);
    if (have <= FEE * 3n) return null;
    const some = (((have * 3n) / 4n) / (E / 1000n)) * (E / 1000n);
    const amount = d.chance(0.6) || some <= FEE * 3n ? have : some;
    const other = `0x${(BigInt(p.from) + (1n << 100n)).toString(16).padStart(40, "0")}` as Hex;
    const to = p.to < 0.4 ? p.from : other;
    if (p.to >= 0.4 && p.to < 0.6) world.earlier.set(other, p.from);
    await spend(p, { kind: "withdraw", payment: { asset: ETH, amount, to, fee: FEE, feeTo, deadline: dueAt() } }, notes);
    return null;
  }
  let steps = 0;
  for (let open = [...plans]; open.length; ) {
    if (++steps % 10 === 0) console.log(`  ${steps} steps, ${open.length} users left`);
    open.sort((a, b) => a.next - b.next);
    const p = open[0];
    const minutes = await act(p);
    if (minutes === null) open = open.slice(1);
    else p.next = clock + Math.max(1, minutes) * MIN;
  }
  return world;
}

/* ---- the program that guesses. It never reads `user`, except to count its hits at the end. ---- */
const near = (a: bigint, b: bigint) => (a > b ? a - b : b - a) <= 1n;
export function guess(w: World, inside: boolean): { answers: (Hex | null)[]; people: number[] } {
  const wallets = [...new Set(w.deposits.map((x) => x.from))];
  const uses = w.uses;
  /* 1. Which uses belong together? */
  const group = uses.map((_, i) => i);
  const find = (i: number): number => (group[i] === i ? i : (group[i] = find(group[i])));
  const join = (a: number, b: number) => (group[find(a)] = find(b));
  uses.forEach((u, i) => {
    if (u.kind !== "sell") return;
    const before = uses.map((x, k) => ({ x, k })).filter(({ x, k }) => k < i && x.kind === "buy" && x.token === u.token && x.got >= u.paid);
    const best = before.find(({ x }) => near(x.got, u.paid)) ?? before.find(({ x }) => near(x.got / 2n, u.paid)) ?? before.sort((a, b) => b.x.time - a.x.time)[0];
    if (best) join(i, best.k);
  });
  if (inside) uses.forEach((u, i) => uses.forEach((x, k) => k < i && x.ip === u.ip && join(i, k)));
  const partsOf = () => {
    const m = new Map<number, number[]>();
    uses.forEach((_, i) => m.set(find(i), [...(m.get(find(i)) ?? []), i]));
    return m;
  };
  const paidIn = (from: Hex, until: number) => w.deposits.filter((x) => x.from === from && x.time <= until).reduce((s, x) => s + x.amount, 0n);
  const flow = (list: number[]) => list.reduce((s, i) => (uses[i].kind === "buy" ? s - uses[i].paid : uses[i].kind === "sell" ? s + uses[i].got : s - uses[i].paid), 0n);
  // A withdrawal of everything: deposits less purchases plus sales, to the last digit.
  const whose = new Map<number, Hex>();
  uses.forEach((u, i) => {
    if (u.kind !== "withdraw") return;
    const parts = [...partsOf()].filter(([g, list]) => g !== find(i) && list.every((k) => uses[k].time <= u.time) && !list.some((k) => uses[k].kind === "withdraw"));
    for (let pick = 1; pick < 1 << Math.min(parts.length, 12); pick++) {
      const chosen = parts.filter((_, k) => (pick >> k) & 1);
      if (chosen.length > 2) continue;
      const from = wallets.find((x) => paidIn(x, u.time) > 0n && near(paidIn(x, u.time) + chosen.reduce((s, [, list]) => s + flow(list), 0n), u.paid));
      if (!from && !(chosen.length === 1 && uses[chosen[0][1].at(-1)!].got === u.paid)) continue;
      for (const [g] of chosen) join(g, i);
      if (from) whose.set(i, from);
      return;
    }
  });
  /* 2. Whose are they? */
  const answers: (Hex | null)[] = uses.map(() => null);
  const taken = new Map<Hex, number>();
  const sure: [number[], Hex][] = [];
  const open: number[][] = [];
  for (const [, list] of partsOf()) {
    const direct = list.map((i) => (uses[i].to ? (wallets.includes(uses[i].to!) ? uses[i].to! : w.earlier.get(uses[i].to!)) : undefined)).find(Boolean) ?? list.map((i) => whose.get(i)).find(Boolean);
    if (direct) sure.push([list, direct]);
    else open.push(list);
  }
  for (const [list, from] of sure) {
    for (const i of list) answers[i] = from;
    taken.set(from, (taken.get(from) ?? 0) + 1);
  }
  for (const list of open) {
    const first = uses[list[0]];
    const score = (from: Hex) => {
      const mine = w.deposits.filter((x) => x.from === from && x.time <= first.time);
      if (!mine.length) return -Infinity;
      let s = -Math.log(1 + (first.time - Math.max(...mine.map((x) => x.time))) / (15 * MIN));
      if (first.kind !== "sell" && paidIn(from, first.time) < first.paid) s -= 4;
      if (first.kind === "buy" && [1n, 2n, 4n].some((k) => near(paidIn(from, first.time) / k, first.paid))) s += 1.5;
      s -= 0.8 * (taken.get(from) ?? 0);
      // The operator also knows which addresses had the site open when the deposit landed.
      if (inside) {
        const ips = new Set(list.map((i) => uses[i].ip));
        s += 4 * (mine.filter((x) => w.visits.some((v) => ips.has(v.ip) && v.from <= x.time && x.time <= v.to)).length / mine.length);
      }
      return s;
    };
    const best = [...wallets].sort((a, b) => score(b) - score(a))[0];
    for (const i of list) answers[i] = best;
    taken.set(best, (taken.get(best) ?? 0) + 1);
  }
  return { answers, people: uses.map((u) => new Set(w.deposits.filter((x) => x.time <= u.time).map((x) => x.from)).size) };
}

const stopFork = await startFork();
process.on("exit", stopFork);
const prover = await nodeProver();
const sum = { trades: 0, exits: 0, chanceT: 0, chanceE: 0, t: [0, 0], e: [0, 0], freshExits: 0, fresh: [0, 0] };
for (let r = 0; r < ROUNDS; r++) {
  const w = await simulate(2612 + r, prover);
  const [out, inn] = [guess(w, false), guess(w, true)];
  const ownerOf = new Map(w.deposits.map((x) => [x.from, x.user]));
  w.uses.forEach((u, i) => {
    const hit = [out, inn].map((g) => Number(ownerOf.get(g.answers[i]!) === u.user));
    const exit = u.kind === "withdraw";
    if (exit) {
      sum.exits++;
      sum.chanceE += 1 / out.people[i];
    } else {
      sum.trades++;
      sum.chanceT += 1 / out.people[i];
    }
    const into = exit ? sum.e : sum.t;
    hit.forEach((h, k) => (into[k] += h));
    if (exit && !ownerOf.has(u.to!) && !w.earlier.has(u.to!)) {
      sum.freshExits++;
      hit.forEach((h, k) => (sum.fresh[k] += h));
    }
  });
  console.log(`run ${r + 1}: ${USERS} users, ${w.deposits.length} deposits, ${w.uses.length} trades and withdrawals; so far ${sum.t[0] + sum.e[0]} of ${sum.trades + sum.exits} linked from public data`);
}
const share = (a: number, b: number) => `${a} of ${b} (${Math.round((100 * a) / Math.max(1, b))}%)`;
console.log(`
chain copy at ${URL_}, ${ROUNDS} runs, ${ROUNDS * USERS} simulated users
                               public data only      with the view of site and relayer      blind guessing
trades                         ${share(sum.t[0], sum.trades)}      ${share(sum.t[1], sum.trades)}      ${Math.round((100 * sum.chanceT) / sum.trades)}%
withdrawals                    ${share(sum.e[0], sum.exits)}      ${share(sum.e[1], sum.exits)}      ${Math.round((100 * sum.chanceE) / sum.exits)}%
  of these to a new wallet     ${share(sum.fresh[0], sum.freshExits)}      ${share(sum.fresh[1], sum.freshExits)}`);
await prover.close();
stopFork();
process.exit(0);
