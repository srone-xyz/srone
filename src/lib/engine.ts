"use client";

import { CHAIN } from "@/config/brand";
import { DEPLOY_BLOCK, RULES, VAULT_ADDRESS, vaultLive } from "@/config/contracts";
import { ChainError, ERROR_WORDS, explain, precheck, read, readVaultEvents, waitForReceipt } from "@/lib/client";
import { VAULT_ABI, callData } from "@/lib/sronevault";
import { MaybeSent, relayAnswer, stillOpen, type Held } from "@/lib/held";
import { VaultLog, unpackEvents } from "@/lib/vaultlog";
import { hex32, randomField } from "@/lib/zk/field";
import { innerFor, keysFrom, type Keys } from "@/lib/zk/keys";
import { Ledger, mostAtOnce, pick, type Entry, type VaultEvent } from "@/lib/zk/ledger";
import { ETH, amountOf, assetOf, build, spendOf, type Built, type Group, type Hex, type Order, type OwnedNote, type Payment, type Spend, type Trade } from "@/lib/zk/spend";

/*
 * The account in this browser. The seed is in memory only while the key is open. Balances are found by reading all vault events and
 * asking of each one "is it mine"; nothing about that question leaves the browser.
 */
export type Sync = "closed" | "reading" | "ok" | "partial" | "error";
export type VaultState = { depositsPaused: boolean; tradesPaused: boolean; publicDeposits: boolean; exitRoom: bigint; buyRoom: bigint; pairs: number };
export type Snapshot = { open: boolean; sync: Sync; /** The contract has entries that this list lacks. */ behind: boolean; problem: string; balances: [Hex, bigint][]; notes: OwnedNote[]; history: Entry[]; depositors: number; vault: VaultState | null; waiting: { size: bigint; to: Hex; closes: number; nullifier: string }[]; /** Sent, but not confirmed. */ held: Held[] };
const EMPTY: Snapshot = { open: false, sync: "closed", behind: false, problem: "", balances: [], notes: [], history: [], depositors: 0, vault: null, waiting: [], held: [] };

let snap: Snapshot = EMPTY;
const listeners = new Set<() => void>();
export const subscribe = (f: () => void) => (listeners.add(f), () => void listeners.delete(f));
export const snapshot = () => snap;
export const emptySnapshot = () => EMPTY;
const set = (p: Partial<Snapshot>) => {
  snap = { ...snap, ...p };
  listeners.forEach((f) => f());
};

let keys: Keys | null = null;
let ledger: Ledger | null = null;
let log: VaultLog | null = null;
let used = 0; // events the ledger has seen
let syncing: Promise<void> | null = null;
let poll: ReturnType<typeof setInterval> | null = null;

export async function openKey(seed: Uint8Array) {
  keys = keysFrom(seed);
  seed.fill(0);
  ledger = new Ledger(keys);
  used = 0;
  set({ ...EMPTY, open: true, sync: vaultLive() ? "reading" : "closed" });
  poll ??= setInterval(() => document.visibilityState === "visible" && void sync(), 12_000);
  if (vaultLive()) await sync();
}
export function closeKey() {
  keys = null;
  ledger = null;
  if (poll) clearInterval(poll);
  poll = null;
  set(EMPTY);
}

/* ---- reading ---- */
export async function vaultState(): Promise<VaultState> {
  const r = <T,>(fn: string) => read<T>({ to: VAULT_ADDRESS, abi: VAULT_ABI, fn });
  const [depositsPaused, tradesPaused, publicDeposits, rooms, pairs] = await Promise.all([r<boolean>("depositsPaused"), r<boolean>("tradesPaused"), r<boolean>("publicDeposits"), r<readonly [bigint, bigint]>("rooms"), r<bigint>("pairCount")]);
  return { depositsPaused, tradesPaused, publicDeposits, exitRoom: rooms[0], buyRoom: rooms[1], pairs: Number(pairs) };
}

type Page = { total: number; block: number; events: unknown[]; behind: boolean; error?: string };
/** This site's copy of the event list, the same for every visitor. */
async function fromSite(have: number): Promise<{ events: VaultEvent[]; done: boolean }> {
  const events: VaultEvent[] = [];
  for (;;) {
    const res = await fetch(`/api/events?from=${have + events.length}`, { cache: "no-store" });
    if (!res.ok) throw new Error("The site's copy could not be read.");
    const p = (await res.json()) as Page;
    events.push(...unpackEvents(p.events));
    if (!p.events.length || have + events.length >= p.total) return { events, done: !p.behind && !p.error };
  }
}
let siteEvents: VaultEvent[] = [];
/** After the site's copy was wrong or missing, the browser reads the chain's public RPC itself. */
let trustSite = true;
const rootNow = async () => BigInt(await read<Hex>({ to: VAULT_ADDRESS, abi: VAULT_ABI, fn: "root" }));

async function readEvents(): Promise<VaultEvent[]> {
  if (trustSite) {
    try {
      siteEvents.push(...(await fromSite(siteEvents.length)).events);
      return siteEvents;
    } catch {
      // Never go on with an old list: the chain itself has the same events in the same order.
      trustSite = false;
      siteEvents = [];
      log = null;
    }
  }
  log ??= new VaultLog(DEPLOY_BLOCK);
  const own = log;
  await readVaultEvents((get, head) => own.read(get, head));
  return own.events;
}

function publish(sync: Sync, vault: VaultState | null, problem = "", behind = false) {
  if (!ledger) return;
  const spent = (n: string) => ![...ledger!.notes.keys()].includes(n);
  set({
    sync,
    behind,
    problem,
    vault,
    balances: [...ledger.balances()],
    notes: [...ledger.notes.values()],
    history: [...ledger.history].reverse(),
    // Only a complete reading can say that a note is gone.
    held: sync === "ok" && !behind ? stillOpen(snap.held, (n) => ledger!.notes.has(n), Date.now() / 1000) : snap.held,
    waiting: snap.waiting.filter((w) => !spent(w.nullifier) && Date.now() / 1000 < w.closes + 900),
  });
}

/** Reads what is new and compares the rebuilt tree with the root in the contract. Only then does the balance count as complete. */
export function sync(): Promise<void> {
  syncing ??= (async () => {
    if (!keys || !vaultLive()) return;
    try {
      for (let attempt = 0; attempt < 4; attempt++) {
        const events = await readEvents();
        const mine = keys;
        if (!ledger || !mine) return;
        try {
          ledger.add(events.slice(used));
          used = events.length;
        } catch {
          // A copy with a hole or in the wrong order: start over from the chain itself.
          startOver();
          continue;
        }
        const [root, state] = await Promise.all([rootNow(), vaultState()]);
        if (!ledger) return;
        const people = new Set(events.flatMap((e) => (e.type === "deposited" ? [e.from] : []))).size;
        set({ depositors: people });
        if (root === ledger.tree.root) return publish("ok", state);
        if (ledger.tree.size > state.pairs || attempt === 2) startOver();
        else {
          publish(snap.sync === "ok" ? "ok" : "reading", state, "", true);
          await new Promise((r) => setTimeout(r, 1500));
        }
      }
      publish("partial", snap.vault, "Some events of the vault could not be read yet, so the balance may be incomplete.");
    } catch (e) {
      publish("error", snap.vault, explain(e));
    }
  })().finally(() => (syncing = null));
  return syncing;
}
function startOver() {
  if (!keys) return;
  trustSite = !trustSite;
  siteEvents = [];
  log = null;
  ledger = new Ledger(keys);
  used = 0;
}

/* ---- making transactions ---- */
export const where = () => ({ chainId: CHAIN.id, vault: VAULT_ADDRESS as Hex });
export const notesOf = (asset: Hex) => {
  const waiting = new Set([...snap.waiting.map((w) => w.nullifier), ...snap.held.flatMap((h) => h.nullifiers)]);
  return ledger ? ledger.of(asset).filter((n) => !waiting.has(ledger!.nullifier(n).toString())) : [];
};
export const balanceOf = (asset: Hex) => notesOf(asset).reduce((s, n) => s + n.amount, 0n);
export const mostOf = (asset: Hex) => mostAtOnce(notesOf(asset));

/** Times are rounded, so that a time limit does not tell one browser from another. */
export const deadlineFrom = (now = Date.now() / 1000) => BigInt(Math.ceil((now + 1200) / 600) * 600);

export type Stage = "making" | "proving" | "sending" | "waiting";
export type Via = { kind: "relayer" } | { kind: "wallet"; from: Hex; send: (tx: { to: string; data: string }) => Promise<string> };
export type Result = { hash: Hex; proofMs: number };

function prepare(order: Order, notes?: OwnedNote[]): Built {
  if (!keys || !ledger) throw new Error("Open your key first.");
  if (snap.sync !== "ok") throw new Error("The balance is still being read. Try again in a moment.");
  const spend = notes ?? pick(notesOf(assetOf(order)), amountOf(order));
  if (!spend) throw new Error(balanceOf(assetOf(order)) >= amountOf(order) ? "This amount sits in more than two notes. Combine notes first." : "Your vault balance does not cover this amount.");
  const full = (snap.vault?.pairs ?? 0) >= RULES.maxPairs;
  const covered = spend.reduce((s, n) => s + n.amount, 0n) === amountOf(order);
  return build({ where: where(), keys, tree: ledger.tree, spend, order, dropEmptyChange: full && covered && order.kind === "withdraw" });
}
const dataOf = (o: Order, s: Spend): Hex => {
  if (o.kind === "buy") return callData.buy(s, o.trade);
  if (o.kind === "sell") return callData.sell(s, o.trade);
  if (o.kind === "withdraw") return callData.withdraw(s, o.payment);
  throw new Error("A shared exit goes through its round.");
};
/** bigint to text, the way /api/relay reads it. */
const texts = (o: Trade | Payment) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === "bigint" ? v.toString() : v.toLowerCase()]));

async function askRelayer(path: string, body: unknown): Promise<Record<string, unknown>> {
  const res = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body), cache: "no-store" }).catch(() => null);
  return relayAnswer(Boolean(res?.ok), res ? await res.json().catch(() => null) : null, (name) => ERROR_WORDS[name] ?? name);
}
const own = (built: Built) => built.nullifiers.map((n) => BigInt(n).toString()).filter((n) => ledger?.notes.has(n));

/** Proof, sending, receipt, new balance. */
export async function perform(order: Order, via: Via, onStage: (s: Stage) => void, notes?: OwnedNote[]): Promise<Result> {
  onStage("making");
  const built = prepare(order, notes);
  onStage("proving");
  const { proveInBrowser } = await import("@/lib/zk/browser");
  const { proof, ms } = await proveInBrowser(built);
  const spend = spendOf(built, proof);
  onStage("sending");
  let hash: Hex | null = null;
  const hold = () => {
    const nullifiers = own(built);
    if (!nullifiers.length || order.kind === "together") return;
    const until = Number(order.kind === "withdraw" ? order.payment.deadline : order.trade.deadline);
    set({ held: [...snap.held, { nullifiers, what: order.kind === "withdraw" && order.payment.amount === order.payment.fee ? "combine" : order.kind, asset: assetOf(order), amount: amountOf(order), hash, until }] });
  };
  if (via.kind === "wallet") {
    const data = dataOf(order, spend);
    await precheck(via.from, VAULT_ADDRESS, data);
    hash = (await via.send({ to: VAULT_ADDRESS, data })) as Hex;
  } else {
    if (order.kind === "together") throw new Error("A shared exit goes through its round.");
    try {
      hash = (await askRelayer("/api/relay", { kind: order.kind, spend, ...(order.kind === "withdraw" ? { payment: texts(order.payment) } : { trade: texts(order.trade) }) })).hash as Hex;
    } catch (e) {
      if (e instanceof MaybeSent) {
        hash = e.hash;
        hold();
      }
      throw e;
    }
  }
  onStage("waiting");
  const r = await waitForReceipt(hash).catch((e) => {
    hold();
    throw e;
  });
  if (!r.ok) throw new ChainError("The transaction was mined, but the vault refused it. Nothing moved.");
  await sync();
  return { hash, proofMs: ms };
}

/** Puts one withdrawal into the running round. The note stays yours until the round is sent. */
export async function join(size: bigint, to: Hex, group: Group, closes: number, onStage: (s: Stage) => void): Promise<{ waiting: number; closes: number }> {
  onStage("making");
  const order: Order = { kind: "together", to: to.toLowerCase() as Hex, group };
  const built = prepare(order);
  onStage("proving");
  const { proveInBrowser } = await import("@/lib/zk/browser");
  const { proof } = await proveInBrowser(built);
  onStage("sending");
  const taken = () => set({ waiting: [...snap.waiting, ...own(built).map((nullifier) => ({ size, to, closes, nullifier }))] });
  try {
    const r = (await askRelayer("/api/relay/group", { spend: spendOf(built, proof), to: order.to, size: size.toString(), deadline: group.deadline.toString() })) as { waiting: number; closes: number };
    taken();
    return r;
  } catch (e) {
    // Perhaps it is in the round. Then the note waits like the others, and is free again when the round is over.
    if (!(e instanceof MaybeSent)) throw e;
    taken();
    throw new Error("No answer arrived. This withdrawal may be in the round, so its note is kept aside until the round is over.");
  }
}
/** Shows the note as free again. A withdrawal alone then leaves the round by itself: the vault skips a note that is spent. */
export const forgetWaiting = () => set({ waiting: [] });

/** The visitor knows better, for example because the wallet shows that nothing was sent. */
export const releaseHeld = () => set({ held: [] });

/** The call data of a deposit for the open key. */
export function depositCall(): { data: Hex } {
  if (!keys) throw new Error("Open your key first.");
  const salt = randomField();
  return { data: callData.deposit(hex32(innerFor(keys, "deposit", salt)), hex32(salt)) };
}
export { ETH };
