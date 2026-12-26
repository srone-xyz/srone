import { saysTooWide, TooWide } from "@/lib/feeds/rpc-errors";
import { decodeVaultLog, type RawLog } from "@/lib/sronevault";
import type { VaultEvent } from "@/lib/zk/ledger";

/* The vault's public list of events, read in order and without holes. The server and the browser both use it. */
export type GetLogs = (from: number, to: number) => Promise<RawLog[]>;
export class Gap extends Error {}

export class VaultLog {
  readonly events: VaultEvent[] = [];
  /** Pairs of notes seen so far. Must be the vault's `pairCount` when nothing is missing. */
  pairs = 0;
  bytes = 0;
  /** Everything up to this block has been read. */
  block: number;
  private span = 9_000_000;
  constructor(deployBlock: number) {
    this.block = deployBlock - 1;
  }

  /** Reads on towards `head` with at most `work` requests. True when it got there. */
  async read(get: GetLogs, head: number, work = 40): Promise<boolean> {
    while (this.block < head && work-- > 0) {
      const from = this.block + 1;
      const to = Math.min(head, from + this.span - 1);
      let logs: RawLog[];
      try {
        logs = await get(from, to);
      } catch (e) {
        if (!(e instanceof TooWide || saysTooWide(e instanceof Error ? e.message : "")) || to === from) throw e;
        this.span = Math.max(1, Math.floor((to - from + 1) / 4));
        continue;
      }
      this.add(logs);
      this.block = to;
      this.span = Math.min(9_000_000, this.span * 2);
    }
    return this.block >= head;
  }

  add(logs: RawLog[]) {
    const n = (v: string) => Number(BigInt(v));
    const sorted = [...logs].sort((a, b) => n(a.blockNumber) - n(b.blockNumber) || n(a.logIndex) - n(b.logIndex));
    const fresh: VaultEvent[] = [];
    let pairs = this.pairs;
    for (const l of sorted) {
      const e = decodeVaultLog(l);
      if (!e) continue;
      if (e.type === "notes" && e.pair !== pairs++) throw new Gap("The list of notes has a hole.");
      fresh.push(e);
      this.bytes += l.data.length;
    }
    this.pairs = pairs;
    this.events.push(...fresh);
  }
}

/* The same events as JSON, for this site's own copy. Numbers are written as 0x strings where they can be large. */
const BIG = new Set(["left", "right", "amount", "salt", "inner", "ethIn", "received", "fee", "credited", "nullifiers"]);
export const packEvents = (events: VaultEvent[]) => events.map((e) => Object.fromEntries(Object.entries(e).map(([k, v]) => [k, typeof v === "bigint" ? `0x${v.toString(16)}` : Array.isArray(v) ? v.map((x) => `0x${x.toString(16)}`) : v])));
export function unpackEvents(list: unknown[]): VaultEvent[] {
  return list.map((e) => Object.fromEntries(Object.entries(e as Record<string, unknown>).map(([k, v]) => [k, !BIG.has(k) ? v : Array.isArray(v) ? v.map((x) => BigInt(x as string)) : BigInt(v as string)])) as unknown as VaultEvent);
}
