import { aggregateKey } from "@/lib/netkey";

/*
 * How many transactions that fail on the chain one visitor, and one whole network, may cause per day. A place is taken before anything is
 * sent, or when somebody joins a shared exit, and given back when nothing was lost. So requests that arrive together, and places that wait
 * in a round, cannot all pass on the same count.
 */
export const FAILS = { visitor: 4, network: 20 } as const;
/** Adds to the counter of one key on one day (days since 1970, UTC) in one step and returns the new value. */
export type Count = (key: string, by: number, day: number) => Promise<number>;
export type Place = { giveBack: () => Promise<void> };
const today = () => Math.floor(Date.now() / 86_400_000);

export class FailLimit {
  private sending = new Set<string>();
  private count: Count;
  constructor(count: Count) {
    this.count = count;
  }

  /** One place for one transaction that is sent now. Only one per visitor at a time. */
  async take(visitor: string): Promise<{ place: Place; done: () => void } | "busy" | "limit"> {
    if (this.sending.has(visitor)) return "busy";
    this.sending.add(visitor);
    const done = () => void this.sending.delete(visitor);
    try {
      const place = await this.reserve(visitor);
      if (place) return { place, done };
    } catch (e) {
      done();
      throw e;
    }
    done();
    return "limit";
  }

  /** A place, or null when this visitor or network has none left. It belongs to the day on which it was taken, also when it comes back later. */
  async reserve(visitor: string): Promise<Place | null> {
    const day = today();
    const taken: string[] = [];
    const giveBack = async () => void (await Promise.allSettled(taken.splice(0).map((k) => this.count(k, -1, day))));
    try {
      for (const [k, max] of this.keys(visitor)) {
        const n = await this.count(k, 1, day);
        taken.push(k);
        if (n > max) {
          await giveBack();
          return null;
        }
      }
    } catch (e) {
      await giveBack();
      throw e;
    }
    return { giveBack };
  }
  private keys(visitor: string): [string, number][] {
    const network = aggregateKey(visitor);
    return [[visitor, FAILS.visitor], ...(network ? [[network, FAILS.network] as [string, number]] : [])];
  }

  /** Counts one more failure of somebody whose place is already used up. */
  async blame(visitor: string): Promise<void> {
    const day = today();
    for (const [k] of this.keys(visitor)) await this.count(k, 1, day);
  }
}

/** The part of the shared store that a counter needs. */
type CounterStore = { incrByEx(key: string, by: number, ttl: number): Promise<number> };
/**
 * Adds to a shared counter that never stays below zero. A counter that has run out in the store starts at zero again, so giving something
 * back would leave it at minus one. Each caller takes back only its own part of that, so two of them cannot push it above zero.
 */
export async function addTo(store: CounterStore, key: string, by: number, ttl: number): Promise<number> {
  const n = await store.incrByEx(key, by, ttl);
  if (n >= 0 || by >= 0) return Math.max(0, n);
  await store.incrByEx(key, Math.min(-by, -n), ttl);
  return 0;
}
