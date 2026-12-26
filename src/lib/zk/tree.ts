import { hashPair } from "@/lib/zk/hash";

/* The vault's tree, rebuilt from public events. Every step adds one pair of leaves; an empty place is 0. Note `side` of pair n is leaf 2n + side. */
export const DEPTH = 24;

const ZEROS: bigint[] = [0n];
for (let i = 1; i <= DEPTH; i++) ZEROS.push(hashPair(ZEROS[i - 1], ZEROS[i - 1]));

export class NoteTree {
  /** levels[l][i] is node i of level l; missing nodes are empty subtrees. */
  private levels: bigint[][] = Array.from({ length: DEPTH + 1 }, () => []);
  private settled = 0;

  /** Pairs added so far. */
  get size() {
    return this.levels[0].length / 2;
  }

  addPair(left: bigint, right: bigint) {
    this.levels[0].push(left, right);
  }

  /** Parents are recomputed once for many pairs. */
  private settle() {
    if (this.settled === this.size) return;
    let from = this.settled * 2;
    let to = this.size * 2 - 1;
    for (let l = 1; l <= DEPTH; l++) {
      from >>= 1;
      to >>= 1;
      const below = this.levels[l - 1];
      for (let i = from; i <= to; i++) this.levels[l][i] = hashPair(below[2 * i] ?? ZEROS[l - 1], below[2 * i + 1] ?? ZEROS[l - 1]);
    }
    this.settled = this.size;
  }

  get root(): bigint {
    this.settle();
    return this.levels[DEPTH][0] ?? ZEROS[DEPTH];
  }

  siblings(index: number): bigint[] {
    this.settle();
    return Array.from({ length: DEPTH }, (_, l) => this.levels[l][(index >> l) ^ 1] ?? ZEROS[l]);
  }

  leaf(index: number): bigint {
    return this.levels[0][index] ?? 0n;
  }
}
