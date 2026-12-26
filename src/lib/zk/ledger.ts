import { commitmentOf, innerOf, nullifierOf } from "@/lib/zk/hash";
import { blindingFor, type Keys } from "@/lib/zk/keys";
import { ETH, type Hex, type OwnedNote } from "@/lib/zk/spend";
import { NoteTree } from "@/lib/zk/tree";

/*
 * Reads the vault's events in chain order and finds the notes of one key. There is nothing to decrypt: a deposit is mine when its inner follows from my key
 * and its salt; a spend is mine when it carries a nullifier of one of my notes.
 */
export type VaultEvent = { tx: Hex; block: number; time?: number } & (
  | { type: "notes"; pair: number; left: bigint; right: bigint }
  | { type: "deposited"; from: Hex; amount: bigint; salt: bigint; inner: bigint }
  | { type: "bought"; token: Hex; ethIn: bigint; received: bigint; fee: bigint; nullifiers: [bigint, bigint]; inner: bigint }
  | { type: "sold"; token: Hex; amount: bigint; credited: bigint; fee: bigint; nullifiers: [bigint, bigint]; inner: bigint }
  | { type: "withdrawn"; asset: Hex; to: Hex; amount: bigint; fee: bigint; nullifiers: [bigint, bigint]; together: boolean }
);

export type Entry = { tx: Hex; block: number; what: "deposit" | "buy" | "sell" | "withdraw" | "together" | "combine"; asset: Hex; amount: bigint; other?: bigint; fee: bigint; to?: Hex };

export class Ledger {
  readonly tree = new NoteTree();
  readonly notes = new Map<string, OwnedNote>();
  readonly history: Entry[] = [];
  /** Where each new leaf is, so that a note can be given its place. Leaves with equal values are told apart by order. */
  private waiting = new Map<bigint, OwnedNote[]>();
  private fresh: { left: bigint; right: bigint; pair: number }[] = [];
  readonly keys: Keys;
  constructor(keys: Keys) {
    this.keys = keys;
  }

  /** One transaction can hold several events, and its leaves come before the event that explains them. */
  add(events: VaultEvent[]) {
    let i = 0;
    while (i < events.length) {
      let j = i;
      while (j < events.length && events[j].tx === events[i].tx) j++;
      this.transaction(events.slice(i, j));
      i = j;
    }
  }

  private transaction(events: VaultEvent[]) {
    this.waiting.clear();
    this.fresh = [];
    for (const e of events) {
      if (e.type !== "notes") continue;
      if (e.pair !== this.tree.size) throw new Error("The list of notes has a gap.");
      this.tree.addPair(e.left, e.right);
      this.fresh.push(e);
    }
    for (const e of events) this.read(e);
    for (const { left, right, pair } of this.fresh) {
      for (const [side, leaf] of [left, right].entries()) {
        const note = leaf === 0n ? undefined : this.waiting.get(leaf)?.shift();
        if (note) this.place({ ...note, index: pair * 2 + side });
      }
    }
  }

  private place(note: OwnedNote) {
    if (note.amount === 0n) return;
    this.notes.set(this.nullifier(note).toString(), note);
  }

  nullifier(n: OwnedNote) {
    return nullifierOf(n.commitment, BigInt(n.index), this.keys.spendKey);
  }

  private expect(asset: Hex, amount: bigint, blinding: bigint) {
    const commitment = commitmentOf(innerOf(this.keys.owner, blinding), BigInt(asset), amount);
    const list = this.waiting.get(commitment) ?? [];
    list.push({ asset, amount, blinding, commitment, index: -1 });
    this.waiting.set(commitment, list);
  }

  /** The notes a spend used up, or null when it is somebody else's. Also puts the change on the list of notes to expect. */
  private take(nullifiers: [bigint, bigint], asset: Hex, amount: bigint) {
    const used = nullifiers.flatMap((n) => this.notes.get(n.toString()) ?? []);
    if (!used.length) return null;
    nullifiers.forEach((n) => this.notes.delete(n.toString()));
    this.expect(asset, used.reduce((s, n) => s + n.amount, 0n) - amount, blindingFor(this.keys, "change", nullifiers[0]));
    return used;
  }

  private read(e: VaultEvent) {
    const at = { tx: e.tx, block: e.block };
    if (e.type === "deposited") {
      const blinding = blindingFor(this.keys, "deposit", e.salt);
      if (innerOf(this.keys.owner, blinding) !== e.inner) return;
      this.expect(ETH, e.amount, blinding);
      this.history.push({ ...at, what: "deposit", asset: ETH, amount: e.amount, fee: 0n });
    } else if (e.type === "bought") {
      if (!this.take(e.nullifiers, ETH, e.ethIn)) return;
      this.expect(e.token, e.received, blindingFor(this.keys, "out", e.nullifiers[0]));
      this.history.push({ ...at, what: "buy", asset: e.token, amount: e.received, other: e.ethIn, fee: e.fee });
    } else if (e.type === "sold") {
      if (!this.take(e.nullifiers, e.token, e.amount)) return;
      this.expect(ETH, e.credited, blindingFor(this.keys, "out", e.nullifiers[0]));
      this.history.push({ ...at, what: "sell", asset: e.token, amount: e.amount, other: e.credited, fee: e.fee });
    } else if (e.type === "withdrawn") {
      if (!this.take(e.nullifiers, e.asset, e.amount)) return;
      this.history.push({ ...at, what: e.together ? "together" : e.amount === e.fee ? "combine" : "withdraw", asset: e.asset, amount: e.amount, fee: e.fee, to: e.to });
    }
  }

  balances(): Map<Hex, bigint> {
    const out = new Map<Hex, bigint>();
    for (const n of this.notes.values()) out.set(n.asset, (out.get(n.asset) ?? 0n) + n.amount);
    return out;
  }

  of(asset: Hex): OwnedNote[] {
    return [...this.notes.values()].filter((n) => n.asset === asset.toLowerCase()).sort((x, y) => (y.amount > x.amount ? 1 : y.amount < x.amount ? -1 : x.index - y.index));
  }
}

/** Up to two notes that cover `amount` with as little left over as possible. Null when no two do. */
export function pick(notes: OwnedNote[], amount: bigint): OwnedNote[] | null {
  let best: OwnedNote[] | null = null;
  let bestSum = 0n;
  const consider = (list: OwnedNote[]) => {
    const sum = list.reduce((s, n) => s + n.amount, 0n);
    if (sum >= amount && (!best || sum < bestSum || (sum === bestSum && list.length < best.length))) [best, bestSum] = [list, sum];
  };
  for (let i = 0; i < notes.length; i++) {
    consider([notes[i]]);
    for (let j = i + 1; j < notes.length; j++) consider([notes[i], notes[j]]);
  }
  return best;
}
/** The most one transaction can move: the two largest notes. */
export const mostAtOnce = (notes: OwnedNote[]) => notes.slice(0, 2).reduce((s, n) => s + n.amount, 0n);
